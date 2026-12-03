/** Undo: reverse an activity entry, if its command supports it and nothing has moved on since. */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import * as s from "@/db/schema";
import { CommandError, defineWrite, notFound, requireScope } from "./core";
import { getCommand } from "./registry";

export const undo = defineWrite({
  name: "undo",
  title: "Undo an action",
  description:
    "Reverse an earlier action by its activity id (from list_activity, where undoable is true). Needs the same scope as the original action. Fails with `conflict` if things changed since; then make the change directly.",
  // Checked against the original command's scope in run().
  scope: "read",
  idempotent: false,
  destructive: false,
  input: z.object({ activityId: z.string().min(1) }),
  async run(ctx, input) {
    const entry = await ctx.db.query.activity.findFirst({
      where: and(eq(s.activity.id, input.activityId), eq(s.activity.crewId, ctx.crewId)),
    });
    if (!entry) throw notFound(`Activity ${input.activityId}`, "Use list_activity to find ids.");
    if (entry.undoneAt) throw new CommandError("rejected", `"${entry.summary}" was already undone.`);
    const cmd = getCommand(entry.command);
    if (!cmd || cmd.kind === "read" || !cmd.undo || entry.undo === null)
      throw new CommandError("rejected", `"${entry.summary}" can't be undone. Make the change directly.`);
    requireScope(ctx, cmd.scope, `Undoing ${cmd.name}`);
    const { summary } = await cmd.undo(ctx, entry.undo);
    await ctx.db
      .update(s.activity)
      .set({ undoneAt: ctx.now, undoneByActivityId: ctx.activityId ?? null })
      .where(eq(s.activity.id, entry.id));
    return { result: { undone: entry.id, summary }, summary: `Undo: ${summary}` };
  },
});
