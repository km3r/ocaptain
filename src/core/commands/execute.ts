/**
 * The one entry point for running a command, from a server action, an MCP
 * tool or a test. Order: validate input → check scope → load crew → run
 * (reads directly; writes in a transaction with an activity row; consequential
 * writes only with a valid confirm token, otherwise a preview).
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import * as s from "@/db/schema";
import { canonicalJson, CONFIRM_TTL_MS, createConfirmToken, verifyConfirmToken } from "../confirm";
import { takeQueued } from "../push";
import {
  actorId,
  actorUserId,
  CommandError,
  requireScope,
  type AnyCommand,
  type CommandContext,
  type ConsequentialCommand,
  type ErrorCode,
  type Queryable,
  type ReadCommand,
  type RunContext,
  type WriteCommand,
  type WriteOutcome,
} from "./core";

export interface ExecuteOptions {
  /** Safe retries: the same key returns the first result without writing again. */
  idempotencyKey?: string;
  /** For consequential commands: the token from the preview. Omit to preview. */
  confirmToken?: string;
}

export type CommandFailure = {
  ok: false;
  error: { code: ErrorCode; message: string; hint?: string; details?: unknown };
};

export type ExecuteResult<O> =
  | {
      ok: true;
      status: "done";
      result: O;
      /** Writes only. */
      summary?: string;
      activityId?: string;
      /** True when an idempotency key matched an earlier run. */
      replayed?: boolean;
      /** Writes only: it queued a push notification to send (src/core/push.ts). */
      pushQueued?: true;
    }
  | {
      ok: true;
      status: "preview";
      summary: string;
      changes: unknown;
      confirmToken: string;
      expiresAt: string;
    }
  | CommandFailure;

/* eslint-disable @typescript-eslint/no-explicit-any */
export type OutputOf<C> =
  C extends ReadCommand<any, infer O>
    ? O
    : C extends WriteCommand<any, infer O>
      ? O
      : C extends ConsequentialCommand<any, any, infer O>
        ? O
        : never;
export type InputOf<C> = C extends { input: infer I extends z.ZodType } ? z.input<I> : never;
/* eslint-enable @typescript-eslint/no-explicit-any */

const fail = (e: CommandError): CommandFailure => ({
  ok: false,
  error: {
    code: e.code,
    message: e.message,
    ...(e.hint ? { hint: e.hint } : {}),
    ...(e.details === undefined ? {} : { details: e.details }),
  },
});

export async function execute<C extends AnyCommand>(
  ctx: CommandContext,
  cmd: C,
  input: InputOf<C>,
  opts: ExecuteOptions = {},
): Promise<ExecuteResult<OutputOf<C>>> {
  try {
    return (await run(ctx, cmd, input, opts)) as ExecuteResult<OutputOf<C>>;
  } catch (e) {
    if (e instanceof CommandError) return fail(e);
    throw e;
  }
}

async function run(
  ctx: CommandContext,
  cmd: AnyCommand,
  rawInput: unknown,
  opts: ExecuteOptions,
): Promise<ExecuteResult<unknown>> {
  if (ctx.actor.kind === "player" && !cmd.forPlayers)
    throw new CommandError("forbidden", "A player link can't do that. Ask an organizer.");
  if (ctx.actor.kind === "link" && !cmd.forLinks)
    throw new CommandError("forbidden", "A shared RSVP link can't do that. Ask an organizer.");
  requireScope(ctx, cmd.scope, cmd.name);
  const parsed = cmd.input.safeParse(rawInput);
  if (!parsed.success)
    throw new CommandError("invalid_input", z.prettifyError(parsed.error), { issues: parsed.error.issues });
  const input: unknown = parsed.data;
  const now = ctx.now ?? new Date();
  const crew = await ctx.db.query.crews.findFirst({ where: eq(s.crews.id, ctx.crewId) });
  if (!crew) throw new CommandError("not_found", "Crew not found.");
  await requireMember(ctx);
  const rctx = (db: Queryable, activityId?: string): RunContext => ({
    db,
    crew,
    crewId: crew.id,
    actor: ctx.actor,
    scopes: ctx.scopes,
    now,
    ...(activityId ? { activityId } : {}),
    ...(ctx.playerLinkSecret ? { playerLinkSecret: ctx.playerLinkSecret } : {}),
  });

  if (cmd.kind === "read") return { ok: true, status: "done", result: await cmd.run(rctx(ctx.db), input) };

  if (opts.idempotencyKey) {
    const prior = await replay(ctx, crew.id, cmd.name, input, opts.idempotencyKey);
    if (prior) return prior;
  }

  if (cmd.kind === "consequential" && !opts.confirmToken) {
    const plan = await cmd.plan(rctx(ctx.db), input);
    return {
      ok: true,
      status: "preview",
      summary: plan.summary,
      changes: plan.changes,
      confirmToken: createConfirmToken(confirmSecret(ctx), binding(ctx, cmd, input, plan.targetVersion), now.getTime()),
      expiresAt: new Date(now.getTime() + CONFIRM_TTL_MS).toISOString(),
    };
  }

  try {
    const done = await ctx.db.transaction(async (tx) => {
      const activityId = crypto.randomUUID();
      const r = rctx(tx, activityId);
      let outcome: WriteOutcome<unknown>;
      if (cmd.kind === "consequential") {
        const plan = await cmd.plan(r, input);
        const check = verifyConfirmToken(
          confirmSecret(ctx),
          opts.confirmToken ?? "",
          binding(ctx, cmd, input, plan.targetVersion),
          now.getTime(),
        );
        if (!check.ok) throw confirmError(check.reason);
        outcome = await cmd.apply(r, input, plan);
      } else {
        outcome = await cmd.run(r, input);
      }
      const entry =
        outcome.noop && !opts.idempotencyKey
          ? undefined
          : await recordActivity(r, cmd, input, outcome, opts.idempotencyKey);
      return {
        ok: true as const,
        status: "done" as const,
        result: outcome.result,
        summary: outcome.summary,
        ...(entry ? { activityId: entry } : {}),
        ...(takeQueued(tx) ? { pushQueued: true as const } : {}),
        noop: !!outcome.noop,
      };
    });
    const { noop, ...result } = done;
    ctx.onWrite?.({
      command: cmd.name,
      crewId: crew.id,
      actor: ctx.actor,
      noop,
      pushQueued: !!result.pushQueued,
    });
    return result;
  } catch (e) {
    // Two concurrent retries with one key: the loser replays the winner.
    if (opts.idempotencyKey && isUniqueViolation(e)) {
      const prior = await replay(ctx, crew.id, cmd.name, input, opts.idempotencyKey);
      if (prior) return prior;
    }
    throw e;
  }
}

/**
 * An organizer, or an agent acting for one, must be a captain of the crew they act in. The adapters
 * (session.ts, mcp-auth.ts) already decide that; this makes a context built anywhere else fail closed
 * (architecture review 2026-12-12 #6). Players and links are bound to their crew by their own token.
 */
async function requireMember(ctx: CommandContext) {
  const userId = actorUserId(ctx.actor);
  if (!userId) return;
  const [member] = await ctx.db
    .select({ u: s.crewMembers.userId })
    .from(s.crewMembers)
    .where(and(eq(s.crewMembers.crewId, ctx.crewId), eq(s.crewMembers.userId, userId)));
  if (!member) throw new CommandError("forbidden", "You're not a captain of this crew.");
}

function confirmSecret(ctx: CommandContext): string {
  const secret = ctx.confirmSecret ?? process.env.CONFIRM_SECRET;
  if (!secret) throw new Error("CONFIRM_SECRET is not set (see .env.example)");
  return secret;
}

const binding = (ctx: CommandContext, cmd: AnyCommand, input: unknown, targetVersion: number | string) => ({
  command: cmd.name,
  params: input,
  actorId: actorId(ctx.actor),
  crewId: ctx.crewId,
  targetVersion,
});

function confirmError(reason: "malformed" | "bad_signature" | "expired" | "mismatch"): CommandError {
  const msg = {
    malformed: "That confirmation isn't valid. Preview again.",
    bad_signature: "That confirmation isn't valid. Preview again.",
    expired: "The preview expired after 10 minutes. Preview again.",
    mismatch: "Something changed since the preview (different input, or someone edited it). Preview again.",
  }[reason];
  return new CommandError("confirm_invalid", msg, { reason }, "Call again without confirmToken for a fresh preview.");
}

async function replay(
  ctx: CommandContext,
  crewId: string,
  command: string,
  input: unknown,
  key: string,
): Promise<ExecuteResult<unknown> | null> {
  const prior = await ctx.db.query.activity.findFirst({
    where: and(eq(s.activity.crewId, crewId), eq(s.activity.idempotencyKey, key)),
  });
  if (!prior) return null;
  // The stored result was shaped for its actor's scopes, so only that actor may replay it.
  if (
    prior.command !== command ||
    canonicalJson(prior.input) !== canonicalJson(input) ||
    actorIdOfEntry(prior) !== actorId(ctx.actor)
  )
    throw new CommandError(
      "idempotency_mismatch",
      `That retry key was already used for a different action (${prior.command}).`,
      undefined,
      `idempotencyKey "${key}" is taken; use a new key for a new action.`,
    );
  return {
    ok: true,
    status: "done",
    result: prior.result,
    summary: prior.summary,
    activityId: prior.id,
    replayed: true,
  };
}

function actorIdOfEntry(e: typeof s.activity.$inferSelect): string {
  switch (e.actorKind) {
    case "user":
      return actorId({ kind: "user", userId: e.actorUserId ?? "" });
    case "agent":
      return actorId({ kind: "agent", userId: e.actorUserId ?? "", clientName: e.clientName ?? "" });
    case "player":
      return actorId({ kind: "player", personId: e.actorPersonId ?? "" });
    case "link":
      // The activity row doesn't keep which link; link commands don't take idempotency keys.
      return "link";
    case "system":
      return actorId({ kind: "system" });
  }
}

async function recordActivity(
  ctx: RunContext,
  cmd: Exclude<AnyCommand, ReadCommand>,
  input: unknown,
  outcome: WriteOutcome<unknown>,
  idempotencyKey: string | undefined,
): Promise<string> {
  const a = ctx.actor;
  const [entry] = await ctx.db
    .insert(s.activity)
    .values({
      id: ctx.activityId,
      crewId: ctx.crewId,
      actorKind: a.kind,
      actorUserId: a.kind === "player" ? (a.viaUserId ?? null) : actorUserId(a),
      actorPersonId: a.kind === "player" ? a.personId : null,
      clientName: a.kind === "agent" ? a.clientName : null,
      command: cmd.name,
      input,
      summary: outcome.summary,
      undo: outcome.undo ?? null,
      undoVersion: outcome.undo === undefined ? null : (cmd.undoVersion ?? 1),
      idempotencyKey: idempotencyKey ?? null,
      result: outcome.secret ? null : (outcome.result ?? null),
      createdAt: ctx.now,
    })
    .returning({ id: s.activity.id });
  if (!entry) throw new Error("activity insert returned no row");
  return entry.id;
}

function isUniqueViolation(e: unknown): boolean {
  for (let cur: unknown = e; cur instanceof Error; cur = cur.cause) {
    if (/UNIQUE constraint failed: activity\./.test(cur.message)) return true;
  }
  return false;
}
