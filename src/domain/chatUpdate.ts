import type { Coverage } from "./coverage";

export interface UpdateInput {
  /** Pre-formatted by the caller in the crew's time zone, e.g. "Thu 12/3 · 7:00 pm". */
  when: string;
  title: string;
  where?: string;
  inNames: readonly string[];
  maybeNames?: readonly string[];
  coverage?: Coverage | null;
  costLine?: string | null;
  rsvpUrl?: string | null;
}

/** Human-readable "needs" from coverage, e.g. ["1 MB", "1 more player"]. */
export function describeNeeds(coverage: Coverage): string[] {
  const needs: string[] = [];
  for (const p of coverage.positions) {
    if (p.short) needs.push(`${p.need - p.have} ${p.position}`);
  }
  if (coverage.anySlots?.short) {
    const n = coverage.anySlots.need - coverage.anySlots.have;
    needs.push(`${n} more player${n === 1 ? "" : "s"}`);
  } else if (needs.length === 0 && coverage.onCourt > 0 && coverage.inCount < coverage.onCourt) {
    const n = coverage.onCourt - coverage.inCount;
    needs.push(`${n} more player${n === 1 ? "" : "s"}`);
  }
  return needs;
}

/** Paste-ready text for the external group chat. Plain text, no markup. */
export function buildUpdateText(input: UpdateInput): string {
  const lines: string[] = [];
  lines.push([input.when, input.where, input.title].filter(Boolean).join(" · "));
  lines.push(`IN (${input.inNames.length}): ${input.inNames.join(", ") || "nobody yet"}`);
  if (input.maybeNames?.length) lines.push(`MAYBE: ${input.maybeNames.join(", ")}`);
  if (input.coverage) {
    const needs = describeNeeds(input.coverage);
    lines.push(needs.length ? `NEED: ${needs.join(", ")}. Reply here if you can play!` : "Full squad. See you there.");
  }
  if (input.costLine) lines.push(input.costLine);
  if (input.rsvpUrl) lines.push(`RSVP: ${input.rsvpUrl}`);
  return lines.join("\n");
}
