/**
 * A crew's look (ADR 0015): an emoji, a decorative colour, and cover emoji for
 * series and events. Pure rules, no DB or React.
 *
 * The crew colour is decorative only. It paints header bands, emoji tiles,
 * link previews and icons, never buttons, chips or anything that shows status,
 * so blue = in/covered and orange = short/owes keep their meaning everywhere.
 */

/** The crew colours, in picker order. Light shades: ink text stays readable on every one. */
export const CREW_COLORS = ["sand", "sky", "clay", "chalk"] as const;
export type CrewColor = (typeof CREW_COLORS)[number];

export const DEFAULT_CREW_COLOR: CrewColor = "sand";
/** Shown when a crew hasn't picked an emoji. */
export const DEFAULT_CREW_EMOJI = "🏐";

/**
 * Each colour as hex, for places CSS variables can't reach (generated images).
 * `band` is the header background; `tile` the emoji tile on it. Pages use the
 * matching `--crew-*` tokens in globals.css; keep the two in step.
 */
export const CREW_PALETTE: Record<CrewColor, { label: string; band: string; tile: string }> = {
  sand: { label: "Sand", band: "#f3e6cc", tile: "#e9cf9e" },
  sky: { label: "Sky", band: "#e3e9f6", tile: "#c6d3ef" },
  clay: { label: "Clay", band: "#f4e1d6", tile: "#e6bfa8" },
  chalk: { label: "Chalk", band: "#ecece7", tile: "#d4d4ce" },
};

export const isCrewColor = (v: unknown): v is CrewColor => CREW_COLORS.includes(v as CrewColor);

const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
const PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
const FLAG = /^\p{Regional_Indicator}{2}$/u;
/** Keycap emoji: 1️⃣, #️⃣, *️⃣. */
const KEYCAP = /^[0-9#*]️?⃣$/u;

/**
 * One emoji, trimmed, or null when the input is anything else (text, two
 * emoji, an emoji with words). A single grapheme covers skin tones, ZWJ
 * families and flags. Empty input is null too, which callers treat as "clear".
 */
export function parseEmoji(input: string): string | null {
  const v = input.trim();
  if (!v) return null;
  const parts = [...segmenter.segment(v)];
  if (parts.length !== 1) return null;
  return PICTOGRAPHIC.test(v) || FLAG.test(v) || KEYCAP.test(v) ? v : null;
}

/** The cover an event shows: its own, else its series', else the crew's emoji. */
export function resolveCover(
  eventCover: string | null | undefined,
  seriesCover: string | null | undefined,
  crewEmoji: string | null | undefined,
): string {
  return eventCover ?? seriesCover ?? crewEmoji ?? DEFAULT_CREW_EMOJI;
}

/** A crew's look as views carry it: always filled in, with defaults. */
export interface CrewLook {
  emoji: string;
  color: CrewColor;
}

export function crewLook(crew: { emoji: string | null; color: string | null }): CrewLook {
  return {
    emoji: crew.emoji ?? DEFAULT_CREW_EMOJI,
    color: isCrewColor(crew.color) ? crew.color : DEFAULT_CREW_COLOR,
  };
}
