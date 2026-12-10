/**
 * Adapters from pages and server actions to the command layer. Pages call
 * `read()`; server actions call `write()`, which authorizes, executes and
 * revalidates. Both go through execute(), like MCP tools will.
 */
import "server-only";
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import {
  execute,
  type AnyCommand,
  type CommandContext,
  type CommandFailure,
  type ExecuteOptions,
  type ExecuteResult,
} from "@/core/commands";
import type { InputOf, OutputOf } from "@/core/commands/execute";
import { flushPushSoon } from "./push";
import { rememberOwnWrite } from "./seen";
import { actingCrew } from "./session";

/** Why a write was refused before it ran: the page's crew isn't this account's anymore. */
const NOT_YOUR_CREW: CommandFailure = {
  ok: false,
  error: {
    code: "forbidden",
    message: "You're not a captain of that crew anymore. Reload to see your crews.",
  },
};

export async function read<C extends AnyCommand>(ctx: CommandContext, cmd: C, input: InputOf<C>): Promise<OutputOf<C>> {
  const r = await execute(ctx, cmd, input);
  if (r.ok && r.status === "done") return r.result;
  if (!r.ok && r.error.code === "not_found") notFound();
  throw new Error(r.ok ? `${cmd.name} returned a preview` : r.error.message);
}

/**
 * Run a command for a server action, in the crew of the page it came from:
 * pass the action's FormData (or the crew id a client component was given).
 * See actingCrew in src/lib/session.ts.
 */
export async function write<C extends AnyCommand>(
  from: FormData | string | undefined,
  cmd: C,
  input: InputOf<C>,
  opts?: ExecuteOptions,
): Promise<ExecuteResult<OutputOf<C>>> {
  const session = await actingCrew(from);
  if (!session) return NOT_YOUR_CREW;
  const { ctx } = session;
  const r = await execute(ctx, cmd, input, opts);
  if (r.ok && r.status === "done") {
    revalidatePath("/", "layout");
    // Home's "new changes" counts other people's and devices' changes, not this one's.
    if (r.activityId && !r.replayed) await rememberOwnWrite(ctx.crewId, r.activityId);
    // set_rsvps, remove_rsvps and update_event may have queued "you moved up" (ADRs 0016, 0022); invite_player an invite notice (ADR 0017).
    if (["set_rsvps", "remove_rsvps", "update_event", "invite_player"].includes(cmd.name)) flushPushSoon(ctx.crewId);
  }
  return r;
}

/** One readable sentence for a failed command, for showing next to a form. */
export function failMessage(f: CommandFailure): string {
  if (f.error.code !== "invalid_input") return f.error.message;
  const issues = (f.error.details as { issues?: { path: PropertyKey[]; message: string }[] } | undefined)?.issues;
  const first = issues?.[0];
  if (!first) return f.error.message;
  const field = first.path.filter((p) => typeof p === "string").join(" ");
  return field ? `${field}: ${first.message}` : first.message;
}
