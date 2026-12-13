/**
 * The command layer (DESIGN §11, ADR 0005): every read and write in ocaptain
 * is a typed, crew-scoped command. Server actions and MCP tools are thin
 * adapters over `execute()`, so the UI and agents share one implementation
 * and the same validation, scoping, privacy and audit rules.
 *
 * Three kinds:
 * - `read`: no side effects, not logged.
 * - `write`: runs in a transaction, records one `activity` row, may be undone.
 * - `consequential`: `plan()` previews exactly what will change; `apply()`
 *   only runs with a confirm token bound to that preview (DESIGN §11.4).
 */
import type { z } from "zod";
import type { Db } from "@/db/client";
import type * as s from "@/db/schema";

/** `community` (ADR 0017): reach beyond this crew, to people the organizer played with and their other crews. */
export const SCOPES = ["read", "rsvp", "lineup", "schedule", "money", "admin", "community"] as const;
export type Scope = (typeof SCOPES)[number];
/** What an organizer gets in the UI. */
export const ALL_SCOPES: ReadonlySet<Scope> = new Set(SCOPES);
/** What a player link can do, at most; commands must also be marked `forPlayers`. */
export const PLAYER_SCOPES: ReadonlySet<Scope> = new Set(["read", "rsvp"]);
/** What a shared RSVP link can do, at most; commands must also be marked `forLinks`. */
export const LINK_SCOPES: ReadonlySet<Scope> = new Set(["read", "rsvp"]);
/** Default grant for a newly connected agent (DESIGN §11.2). */
export const DEFAULT_AGENT_SCOPES: readonly Scope[] = ["read", "rsvp", "lineup", "schedule"];

export type Actor =
  | { kind: "user"; userId: string }
  | { kind: "agent"; userId: string; clientName: string }
  /**
   * A person answering for themselves: on their player link, or (`viaUserId`) signed in to the
   * account linked to them, at /me. Activity names the account, so nobody passes as someone else.
   */
  | { kind: "player"; personId: string; viaUserId?: string }
  /**
   * Someone on a shared event, series or crew RSVP link (ADR 0013, 0014). Not a person:
   * they pick a name per request, so commands take the person as input and
   * keep to the link's event or series.
   */
  | { kind: "link"; link: { kind: "event" | "series" | "crew"; id: string } }
  | { kind: "system" };

/** Stable identity string, used to bind confirm tokens to whoever previewed. */
export function actorId(a: Actor): string {
  switch (a.kind) {
    case "user":
      return `user:${a.userId}`;
    case "agent":
      return `user:${a.userId}/agent:${a.clientName}`;
    case "player":
      return `player:${a.personId}`;
    case "link":
      return `link:${a.link.kind}:${a.link.id}`;
    case "system":
      return "system";
  }
}

/** The account behind an actor (an organizer, or the one an agent acts for); null for players and system. */
export function actorUserId(a: Actor): string | null {
  return a.kind === "user" || a.kind === "agent" ? a.userId : null;
}

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Either the database or an open transaction. Handlers only see this. */
export type Queryable = Db | Tx;
export type Crew = typeof s.crews.$inferSelect;

/** What a caller supplies: who is acting, in which crew, with which scopes. */
export interface CommandContext {
  db: Db;
  crewId: string;
  actor: Actor;
  scopes: ReadonlySet<Scope>;
  /** Injectable clock for tests. */
  now?: Date;
  /** HMAC secret for confirm tokens; defaults to env CONFIRM_SECRET. */
  confirmSecret?: string;
  /** HMAC secret for player links; defaults to env PLAYER_LINK_SECRET. */
  playerLinkSecret?: string;
  /**
   * Called once a write has committed (not for reads, previews, failures or replays). The adapters that
   * build contexts use it to send what the write queued right after the response (src/lib/after-write.ts).
   */
  onWrite?: (w: CommittedWrite) => void;
}

/** What `onWrite` hears about a committed write. */
export interface CommittedWrite {
  command: string;
  crewId: string;
  actor: Actor;
  /** The write changed nothing (the same answer sent again). */
  noop: boolean;
  /** It queued a push notification (src/core/push.ts). */
  pushQueued: boolean;
}

/** What a handler receives: the crew row is loaded and `db` may be a transaction. */
export interface RunContext {
  db: Queryable;
  crew: Crew;
  crewId: string;
  actor: Actor;
  scopes: ReadonlySet<Scope>;
  now: Date;
  /** Writes only: the id the activity row will get, so a command can reference its own entry. */
  activityId?: string;
  /** Passed through from CommandContext; read it with playerLinkSecret(). */
  playerLinkSecret?: string;
}

export const ERROR_CODES = [
  "invalid_input",
  "not_found",
  "forbidden",
  "conflict",
  "ambiguous",
  "confirm_invalid",
  "idempotency_mismatch",
  "rejected",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/**
 * An expected failure (DESIGN §11.1 principle 5). `message` is for people and
 * shows in the UI; `hint` says what an agent should call next (tool names,
 * ids) and is added to MCP errors only. Anything else thrown is a bug.
 */
export class CommandError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
    readonly hint?: string,
  ) {
    super(message);
    this.name = "CommandError";
  }
}

export const notFound = (what: string, hint?: string) =>
  new CommandError("not_found", `${what} not found in this crew.`, undefined, hint);

export function requireScope(ctx: Pick<RunContext, "scopes">, scope: Scope, why = "") {
  if (!ctx.scopes.has(scope))
    throw new CommandError(
      "forbidden",
      `${why || "This"} needs the "${scope}" scope. An organizer can grant it in Settings → Advanced → Agents.`,
      { scope },
    );
}

/** MCP tool annotations (DESIGN §11.3). Derived, so they can't drift from `kind`. */
export interface Annotations {
  title: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: false;
}

export interface WriteOutcome<O> {
  result: O;
  /** One line a person can read: "Set 4 RSVPs for Week 4 vs Net Results". */
  summary: string;
  /** Data for `undo`; omit when the action can't be reversed. */
  undo?: unknown;
  /** Nothing changed (e.g. the same RSVPs sent twice): no activity row unless an idempotency key needs one. */
  noop?: boolean;
  /**
   * The result holds a one-time secret (a new invite link). It isn't kept in
   * the activity log, so a retry with the same idempotency key gets null.
   */
  secret?: boolean;
}

interface Base<I extends z.ZodType> {
  name: string;
  title: string;
  /** For the model: what it does, when to use it, what it returns. */
  description: string;
  scope: Scope;
  input: I;
  /**
   * A player may run this through their link (actor kind "player").
   * Every other command refuses players, whatever their scopes.
   */
  forPlayers?: boolean;
  /**
   * Someone on a shared RSVP link may run this (actor kind "link"). Every
   * other command refuses them, `forPlayers` ones included.
   */
  forLinks?: boolean;
}

export interface ReadCommand<I extends z.ZodType = z.ZodType, O = unknown> extends Base<I> {
  kind: "read";
  run(ctx: RunContext, input: z.output<I>): Promise<O>;
}

export interface Undoable {
  /**
   * Reverse a previous run from its stored undo data. Throw `conflict` if things moved on. Parse the data
   * with a strict schema (known fields only): data that doesn't parse is refused as too old to undo.
   */
  undo?(ctx: RunContext, data: unknown): Promise<{ summary: string }>;
  /**
   * The shape of this command's undo data, stored with each entry (default 1). Bump it when the data
   * changes so an older entry would be misread (a field renamed, removed or reinterpreted); undo then
   * refuses older entries. Adding an optional field doesn't need a bump.
   */
  undoVersion?: number;
}

export interface WriteCommand<I extends z.ZodType = z.ZodType, O = unknown> extends Base<I>, Undoable {
  kind: "write";
  /** Same input twice leaves the same state (e.g. set_rsvps). */
  idempotent: boolean;
  /** May remove or overwrite information. */
  destructive: boolean;
  run(ctx: RunContext, input: z.output<I>): Promise<WriteOutcome<O>>;
}

export interface Plan<P> {
  /** Version of the thing being changed; the confirm token is bound to it. */
  targetVersion: number | string;
  /** Exactly what would change, for the user to approve. */
  changes: P;
  summary: string;
}

export interface ConsequentialCommand<I extends z.ZodType = z.ZodType, P = unknown, O = unknown>
  extends Base<I>, Undoable {
  kind: "consequential";
  destructive: boolean;
  plan(ctx: RunContext, input: z.output<I>): Promise<Plan<P>>;
  apply(ctx: RunContext, input: z.output<I>, plan: Plan<P>): Promise<WriteOutcome<O>>;
}

// `any` here only erases the generic parameters for the registry; every
// command is still type-checked against its own schema where it's defined.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyCommand = ReadCommand<any, any> | WriteCommand<any, any> | ConsequentialCommand<any, any, any>;

export const defineRead = <I extends z.ZodType, O>(c: Omit<ReadCommand<I, O>, "kind">): ReadCommand<I, O> => ({
  kind: "read",
  ...c,
});
export const defineWrite = <I extends z.ZodType, O>(c: Omit<WriteCommand<I, O>, "kind">): WriteCommand<I, O> => ({
  kind: "write",
  ...c,
});
export const defineConsequential = <I extends z.ZodType, P, O>(
  c: Omit<ConsequentialCommand<I, P, O>, "kind">,
): ConsequentialCommand<I, P, O> => ({ kind: "consequential", ...c });

export function annotationsFor(c: AnyCommand): Annotations {
  return {
    title: c.title,
    readOnlyHint: c.kind === "read",
    destructiveHint: c.kind !== "read" && c.destructive,
    idempotentHint: c.kind === "read" || (c.kind === "write" && c.idempotent),
    openWorldHint: false,
  };
}
