/**
 * A crew's look on screen (ADR 0014): the emoji tile, the crew line and the
 * coloured header band on links. The crew colour comes from `data-crew-color`
 * and the `crew-band` / `crew-tile` tokens; it is decorative only, so nothing
 * here carries status.
 */
import type { ReactNode } from "react";
import type { CrewColor, CrewLook } from "@/domain/look";
import { cx } from "./ui";

/** Puts a subtree in a crew's colour. */
export const crewColorAttr = (color: CrewColor) => ({ "data-crew-color": color });

const TILE = {
  sm: "size-7 rounded-lg text-base",
  md: "size-11 rounded-xl text-[24px]",
  lg: "size-16 rounded-2xl text-[36px]",
} as const;

/**
 * An emoji on the crew-coloured tile. Decorative: the name next to it says
 * what it is, so screen readers skip the emoji.
 */
export function EmojiTile({
  emoji,
  size = "md",
  className,
}: {
  emoji: string;
  size?: keyof typeof TILE;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        "inline-flex shrink-0 items-center justify-center bg-crew-tile leading-none",
        TILE[size],
        className,
      )}
    >
      {emoji}
    </span>
  );
}

/** "🦈 Thursday Crew": the crew's emoji and name, for page tops. */
export function CrewLine({
  look,
  name,
  emoji = true,
  className,
}: {
  look: CrewLook;
  name: ReactNode;
  /** False when the same emoji already shows big nearby. */
  emoji?: boolean;
  className?: string;
}) {
  return (
    <span className={cx("flex min-h-7 min-w-0 items-center gap-2 text-[13px] font-semibold text-ink-2", className)}>
      {emoji && <EmojiTile emoji={look.emoji} size="sm" />}
      <span className="truncate">{name}</span>
    </span>
  );
}

/**
 * The header band of a player or RSVP link: full width in the crew colour,
 * content in the page column. `cover` is the big tile above the title.
 */
export function LinkHero({
  look,
  crewName,
  cover,
  title,
  children,
}: {
  look: CrewLook;
  crewName: string;
  cover?: string;
  title: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header {...crewColorAttr(look.color)} className="bg-crew-band">
      <div className="mx-auto flex w-full max-w-md flex-col gap-2 px-4 pt-6 pb-5">
        <CrewLine look={look} name={crewName} emoji={cover !== look.emoji} />
        {cover && <EmojiTile emoji={cover} size="lg" className="mt-2" />}
        <h1 className="font-display text-[32px] leading-[1.05] font-bold tracking-tight">{title}</h1>
        {children}
      </div>
    </header>
  );
}
