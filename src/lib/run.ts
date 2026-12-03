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
import { requireCrew } from "./session";

export async function read<C extends AnyCommand>(ctx: CommandContext, cmd: C, input: InputOf<C>): Promise<OutputOf<C>> {
  const r = await execute(ctx, cmd, input);
  if (r.ok && r.status === "done") return r.result;
  if (!r.ok && r.error.code === "not_found") notFound();
  throw new Error(r.ok ? `${cmd.name} returned a preview` : r.error.message);
}

export async function write<C extends AnyCommand>(
  cmd: C,
  input: InputOf<C>,
  opts?: ExecuteOptions,
): Promise<ExecuteResult<OutputOf<C>>> {
  const { ctx } = await requireCrew();
  const r = await execute(ctx, cmd, input, opts);
  if (r.ok && r.status === "done") revalidatePath("/", "layout");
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
