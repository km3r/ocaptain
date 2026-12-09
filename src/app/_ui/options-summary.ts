/**
 * The short line a closed "More options" shows about what's set inside it
 * (complexity review 2.1), e.g. "Court 2 · cap 12 · GroupMe". Built from
 * the fields' names and values, so it follows what a saved draft filled in.
 */

/** A field's value: text, or a checkbox's checked state. */
export type OptionValues = Record<string, string | boolean | undefined>;

/** A new event's length when nobody changes it; anything else is worth a mention. */
export const DEFAULT_LENGTH_MINUTES = 120;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-12" → "Dec 12", without a time zone getting a say. */
function shortDate(iso: string): string | null {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(iso);
  const month = m && MONTHS[Number(m[1]) - 1];
  return m && month ? `${month} ${Number(m[2])}` : null;
}

export function optionsSummary(v: OptionValues): string {
  const text = (k: string) => {
    const x = v[k];
    return typeof x === "string" ? x.trim() : "";
  };
  const parts: string[] = [];
  const length = Number(text("durationMinutes"));
  if (text("durationMinutes") && Number.isFinite(length) && length !== DEFAULT_LENGTH_MINUTES)
    parts.push(`${length} min`);
  if (text("court")) parts.push(text("court"));
  if (text("opponent")) parts.push(`vs ${text("opponent")}`);
  if (text("capacity")) parts.push(`cap ${text("capacity")}`);
  const closes = shortDate(text("rsvpDeadlineDate"));
  if (closes) parts.push(`RSVPs close ${closes}`);
  if (text("chatUrl")) parts.push(text("chatLabel") || "chat link");
  if (text("albumUrl")) parts.push(text("albumLabel") || "album");
  if (text("coverEmoji")) parts.push(text("coverEmoji"));
  if (v.hideFromCrewLink === true) parts.push("off the crew link");
  if (text("notes")) parts.push("notes");
  return parts.join(" · ");
}
