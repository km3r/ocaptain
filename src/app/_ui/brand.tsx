/**
 * The app mark: a volleyball on the ink tile, for generated icons
 * (ImageResponse renders this, so plain inline styles and SVG only).
 */
import { CREW_PALETTE, type CrewColor } from "@/domain/look";

export const INK = "#15171C";
export const ACCENT = "#1D4ED8";

export function Mark({ size, padding = 0 }: { size: number; padding?: number }) {
  const ball = size - padding * 2;
  return (
    <div
      style={{
        width: size,
        height: size,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: INK,
      }}
    >
      <svg width={ball * 0.72} height={ball * 0.72} viewBox="0 0 100 100" fill="none">
        <circle cx="50" cy="50" r="44" fill="#FFFFFF" />
        <g stroke={ACCENT} strokeWidth="7" strokeLinecap="round" fill="none">
          {[0, 120, 240].map((deg) => (
            <path key={deg} d="M50 50 Q 72 34 63 10" transform={`rotate(${deg} 50 50)`} />
          ))}
        </g>
        <circle cx="50" cy="50" r="44" stroke={INK} strokeWidth="4" />
      </svg>
    </div>
  );
}

/**
 * A crew's emoji on its colour tile, for generated images (installed icons,
 * link preview cards). ImageResponse draws the emoji from Twemoji (ADR 0015).
 */
export function CoverMark({
  emoji,
  color,
  size,
  padding = 0,
  radius = 0,
}: {
  emoji: string;
  color: CrewColor;
  size: number;
  /** Space kept clear around the emoji (maskable icons get cropped). */
  padding?: number;
  radius?: number;
}) {
  return (
    <div
      style={{
        width: size,
        height: size,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: CREW_PALETTE[color].tile,
        borderRadius: radius,
        fontSize: (size - padding * 2) * 0.62,
      }}
    >
      {emoji}
    </div>
  );
}
