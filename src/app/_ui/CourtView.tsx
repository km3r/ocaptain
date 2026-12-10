/**
 * The court, read-only: who stands where in a lineup's starting rotation. The same picture as the lineup
 * builder's court (same frame, same tiles), for the event page's "Who's where". Pure: no hooks, so it
 * renders on the server.
 */
import type { ReactNode } from "react";
import { cx } from "@/app/_ui/ui";
import type { LineupSlotView } from "@/core/commands";
import {
  getFormat,
  liberoReplacesSlot,
  rotationSlots,
  supportsSystem,
  ZONE_NAMES,
  zonesForRotation,
  type FormatId,
  type LineupSystem,
} from "@/domain/formats";

export const FRONT_ZONES = [4, 3, 2];
export const BACK_ZONES = [5, 6, 1];

/** The court's sand, net and "front row" label, around the rows of tiles. Shared with the builder. */
export function CourtFrame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx("flex flex-col gap-2 rounded-2xl bg-court px-2.5 pb-3", className)}>
      <div
        aria-hidden="true"
        className="-mx-2.5 h-2.5 rounded-t-2xl border-b-[3px] border-ink bg-[repeating-linear-gradient(90deg,var(--color-ink)_0_2px,transparent_2px_8px)]"
      />
      <span aria-hidden="true" className="text-center text-[11px] font-bold tracking-wider text-[#5b3a0e]">
        NET · FRONT ROW
      </span>
      {children}
    </div>
  );
}

/** A dashed line between the front and back rows. */
export function CourtMidline() {
  return <div aria-hidden="true" className="my-0.5 border-t-2 border-dashed border-[#5b3a0e]/50" />;
}

interface Props {
  /** Names the court for screen readers, e.g. "Plan A: who's where". */
  label: string;
  format: FormatId;
  system: LineupSystem;
  startRotation: number;
  slots: LineupSlotView[];
}

export function CourtView({ label, format: formatId, system: wanted, startRotation, slots }: Props) {
  const format = getFormat(formatId);
  const system = supportsSystem(format, wanted) ? wanted : "standard";
  const rotation = startRotation - 1;
  const zones = zonesForRotation(format, rotation, system);
  const bySlot = new Map(slots.map((s) => [s.key, s]));
  const order = rotationSlots(format, system);
  const spotOf = new Map(order.map((d, i) => [d.key, i + 1]));
  const netMiddle = system === "typewriter" ? format.typewriter?.middle : undefined;
  const libero = slots.find((s) => s.offRotation);
  const liberoFor = liberoReplacesSlot(format, rotation, system);
  const sixes = format.onCourt === 6;

  const tile = (z: number) => {
    const key = zones.get(z);
    const sl = key ? bySlot.get(key) : undefined;
    if (!sl) return <li key={z} aria-hidden="true" />;
    const spot = spotOf.get(sl.key);
    const atNet = sl.key === netMiddle;
    const where = sixes ? ZONE_NAMES[z] : `zone ${z}`;
    return (
      <li
        key={z}
        aria-label={`${where}: ${sl.label}, ${sl.person?.name ?? "open"}${spot ? `, serve order ${spot}` : ""}${atNet ? ", stays at the net" : ""}`}
        className={cx(
          "flex min-h-16 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl border-2 px-1 py-1.5 text-center",
          !sl.person
            ? "border-dashed border-[#a07a3a] bg-white/35"
            : atNet
              ? "border-accent bg-surface"
              : "border-surface bg-surface",
        )}
      >
        <span className="text-[11px] font-bold text-[#5b3a0e]">
          {spot && order.length > 1 ? `${spot} · ` : ""}
          {sl.label}
        </span>
        {sl.person ? (
          <span className="w-full font-display text-[15px] leading-tight font-bold break-words">{sl.person.name}</span>
        ) : (
          <span className="text-[13px] text-muted italic">Open</span>
        )}
      </li>
    );
  };

  const liberoTarget = liberoFor ? bySlot.get(liberoFor) : undefined;
  return (
    <section aria-label={label} className="flex flex-col gap-1.5">
      <CourtFrame>
        {sixes ? (
          <>
            <ol aria-label="Front row" className="grid grid-cols-3 gap-2">
              {FRONT_ZONES.map(tile)}
            </ol>
            <CourtMidline />
            <ol aria-label="Back row" className="grid grid-cols-3 gap-2">
              {BACK_ZONES.map(tile)}
            </ol>
          </>
        ) : (
          <ol className="grid grid-cols-2 gap-2">
            {Array.from({ length: format.onCourt }, (_, i) => format.onCourt - i).map(tile)}
          </ol>
        )}
        {/* An empty libero box is a choice, not a gap: leave it out. */}
        {libero?.person && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-[#5b3a0e]">
            <span className="text-[11px] font-bold tracking-wider">LIBERO</span>
            <span className="rounded-lg bg-surface px-2.5 py-1 font-display text-[15px] font-bold text-ink">
              {libero.person.name}
            </span>
            <span>
              {liberoTarget
                ? `in for ${liberoTarget.person?.name ?? liberoTarget.label}`
                : "swaps for the back-row middle"}
            </span>
          </p>
        )}
      </CourtFrame>
      {order.length > 1 && (
        <span className="text-xs text-muted">Rotation {startRotation}, where you start. Numbers are serve order.</span>
      )}
    </section>
  );
}
