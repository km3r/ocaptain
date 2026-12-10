"use client";
/**
 * The lineup builder (DESIGN §4 flow 4, mockups "Lineup builder"): pick the
 * starting rotation, then tap a player and a spot, in serve order from right
 * back going counter-clockwise. No drag-only interactions, so it works
 * one-handed and for agents driving a browser. Rotations and checks are
 * computed here with the same pure domain functions the server uses; the coed
 * rule needs lineup categories, which never reach the browser, so it's checked
 * on save.
 */
import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { saveLineupAction, undoLineupSaveAction } from "@/app/actions";
import { btn, cx } from "@/app/_ui/ui";
import type { LineupView } from "@/core/commands";
import {
  firstSlotZone,
  getFormat,
  liberoReplacesSlot,
  lineupSlots,
  POSITION_LABELS,
  rotationCount,
  rotationSlots,
  ZONE_NAMES,
  zonesForRotation,
  type FormatId,
  type LineupSystem,
  type Position,
  type SlotDef,
} from "@/domain/formats";
import {
  checkLineup,
  clearSlot,
  describeWarning,
  isMinor,
  moveToSlot,
  switchLineupSystem,
  type LineupWarning,
} from "@/domain/lineup";
import type { RsvpStatus } from "@/domain/types";

export interface BuilderPerson {
  id: string;
  name: string;
  positions: Position[];
  /** Null: not on the RSVP list (e.g. placed by an agent). */
  status: RsvpStatus | null;
}

interface Props {
  /** The crew this page shows: the save acts there (CrewScope). */
  crewId: string;
  eventId: string;
  eventTitle: string;
  format: FormatId;
  lineup: LineupView;
  options: { id: string; name: string; isPrimary: boolean }[];
  people: BuilderPerson[];
  hasCoedRule: boolean;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;
const FRONT = [4, 3, 2];
const BACK = [5, 6, 1];

function slotFlag(w: LineupWarning): [string, string] | null {
  switch (w.kind) {
    case "not_confirmed":
      return [
        w.slot,
        w.status === "maybe" ? "maybe" : w.status === "out" ? "out" : w.status === "invited" ? "no answer" : w.status,
      ];
    case "unknown_player":
      return [w.slot, "no RSVP"];
    case "second_choice":
      return [w.slot, "2nd choice"];
    case "off_position":
      return [w.slot, "off-position"];
    default:
      return null;
  }
}

export function LineupBuilder(props: Props) {
  const { lineup, people, eventId } = props;
  const format = getFormat(props.format);
  const initial = useMemo(
    () =>
      Object.fromEntries(lineup.slots.flatMap((s) => (s.person ? [[s.key, s.person.id]] : []))) as Record<
        string,
        string
      >,
    [lineup.slots],
  );
  const [name, setName] = useState(lineup.name);
  const [system, setSystem] = useState<LineupSystem>(lineup.system);
  const [start, setStart] = useState(lineup.startRotation);
  const [slots, setSlots] = useState<Record<string, string>>(initial);
  const [selected, setSelected] = useState<string | null>(null);
  /** The rotation on the court (0-based); starts at the starting rotation. */
  const [rotation, setRotation] = useState(lineup.startRotation - 1);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  /** Right after a save: "Saved · Undo" for a few seconds (the earlier review's toast pattern). */
  const [saved, setSaved] = useState<{ activityId: string | null } | null>(null);
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(null), 8000);
    return () => clearTimeout(t);
  }, [saved]);

  const defs = lineupSlots(format, system);
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const personById = new Map(people.map((p) => [p.id, p]));
  const nameOf = (id: string) => personById.get(id)?.name;
  const slotOf = (pid: string) => Object.keys(slots).find((k) => slots[k] === pid);

  const dirty =
    name.trim() !== lineup.name ||
    system !== lineup.system ||
    start !== lineup.startRotation ||
    JSON.stringify(Object.entries(slots).sort()) !== JSON.stringify(Object.entries(initial).sort());

  const attendees = people.flatMap((p) => (p.status ? [{ ...p, status: p.status }] : []));
  const warnings = checkLineup(format, slots, attendees, { system, allowTypewriter: lineup.allowTypewriter });
  const flags = new Map(warnings.map(slotFlag).filter((x): x is [string, string] => x !== null));
  type Check = { text: string; level: "warn" | "minor" | "info" };
  const checks: Check[] = [
    ...warnings.map((w) => ({
      text: describeWarning(w, { nameOf, format, system }),
      level: isMinor(w) ? ("minor" as const) : ("warn" as const),
    })),
    // Coed needs categories, which stay on the server: show the saved result, or say when it's checked.
    ...(props.hasCoedRule
      ? dirty
        ? [{ text: "Coed rule is checked when you save.", level: "info" as const }]
        : lineup.checks.filter((c) => c.startsWith("Coed rule")).map((text) => ({ text, level: "warn" as const }))
      : []),
  ];

  const cycle = Math.max(1, rotationCount(format, system));
  const r = mod(rotation, cycle);
  const zones = zonesForRotation(format, r, system);
  const server = zones.get(1);
  const liberoFor = liberoReplacesSlot(format, r, system);
  const libero = defs.find((d) => d.offRotation);
  const order = rotationSlots(format, system);
  /** Single middle: the one middle, who stays at the net. */
  const netMiddle = system === "typewriter" ? format.typewriter?.middle : undefined;
  const first = order[0];
  const startsAt = (rot: number) => {
    const z = firstSlotZone(format, rot - 1, system);
    if (!first || !z) return null;
    const who = first.position ? POSITION_LABELS[first.position] : first.label;
    return `${who} ${format.onCourt === 6 ? ZONE_NAMES[z] : `in zone ${z}`}`;
  };
  const pickStart = (n: number) => {
    setStart(n);
    setRotation(n - 1);
  };

  const tapSlot = (key: string) => {
    setError(null);
    if (selected) {
      setSlots(moveToSlot(slots, key, selected));
      setSelected(null);
    } else if (slots[key]) {
      setSelected(slots[key] ?? null);
    }
  };
  const switchSystem = (to: LineupSystem) => {
    if (to === system) return;
    setSlots(switchLineupSystem(format, slots, to));
    setSystem(to);
    setRotation(start - 1);
    setSelected(null);
  };
  const discard = () => {
    setName(lineup.name);
    setSystem(lineup.system);
    setStart(lineup.startRotation);
    setRotation(lineup.startRotation - 1);
    setSlots(initial);
    setSelected(null);
    setError(null);
  };
  const save = () =>
    startSaving(async () => {
      const res = await saveLineupAction({
        crewId: props.crewId,
        lineupId: lineup.id,
        version: lineup.version,
        name: name.trim() || lineup.name,
        system,
        startRotation: start,
        slots,
      });
      if (res.error) setError(res.error);
      else setSaved({ activityId: res.activityId ?? null });
    });
  const undoSave = (activityId: string) =>
    startSaving(async () => {
      const res = await undoLineupSaveAction({ crewId: props.crewId, activityId });
      if (res.error) setError(res.error);
      else window.location.reload();
    });

  const onCourt = new Set(Object.values(slots));
  const bench = people.filter((p) => !onCourt.has(p.id) && p.status !== null && p.status !== "out");
  const selectedOnCourt = selected ? slotOf(selected) : undefined;

  const tile = (def: SlotDef, zone?: number, compact = false, order?: number) => {
    const pid = slots[def.key];
    const person = pid ? (nameOf(pid) ?? "Someone") : null;
    const flag = flags.get(def.key);
    const isSel = !!pid && pid === selected;
    const atNet = def.key === netMiddle;
    const aria = [
      order ? `Spot ${order}` : null,
      zone ? `Zone ${zone}` : null,
      def.label,
      person ?? "empty",
      atNet && zone ? "stays at the net" : null,
      flag ? `(${flag})` : null,
      zone === 1 ? "serving" : null,
    ]
      .filter(Boolean)
      .join(", ");
    return (
      <button
        key={def.key}
        type="button"
        onClick={() => tapSlot(def.key)}
        aria-label={aria}
        aria-pressed={isSel}
        className={cx(
          "flex flex-col items-center justify-center gap-0.5 rounded-xl border-2 px-1 text-ink transition-colors",
          compact ? cx("min-h-13 px-3", !order && "min-w-28") : "min-h-24",
          !person
            ? "border-dashed border-[#a07a3a] bg-white/35"
            : flag
              ? "border-warn bg-warn-tint"
              : atNet && zone
                ? "border-accent bg-surface"
                : "border-surface bg-surface",
          isSel && "ring-4 ring-accent/60",
          selected && !isSel && "outline-2 -outline-offset-4 outline-accent/50 outline-dashed",
        )}
      >
        {(!compact || order) && (
          <span className="text-[11px] font-bold text-[#5b3a0e]">
            {zone ? `Z${zone} · ` : order ? `${order} · ` : ""}
            {def.label}
          </span>
        )}
        <span className="font-display text-[17px] leading-tight font-bold">{person ?? "+ add"}</span>
        {atNet && zone && (
          <span className="rounded-md bg-accent px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white uppercase">
            Stays at net
          </span>
        )}
        {flag && <span className="text-[11px] font-semibold text-warn-ink">{flag}</span>}
      </button>
    );
  };

  const zoneTile = (z: number) => {
    const key = zones.get(z);
    const def = key ? byKey.get(key) : undefined;
    return def ? tile(def, z) : <div key={z} />;
  };

  return (
    <div className="flex flex-col gap-4 px-4">
      {/* Plans (lineup options) */}
      <nav aria-label="Plans" className="pill-row -mx-4 flex gap-1.5 overflow-x-auto px-4">
        {props.options.map((o) => {
          const on = o.id === lineup.id;
          return (
            <Link
              key={o.id}
              href={`/events/${eventId}/lineups/${o.id}`}
              aria-current={on ? "page" : undefined}
              onClick={(e) => {
                if (!on && dirty && !window.confirm("Discard your unsaved changes?")) e.preventDefault();
              }}
              className={cx(
                "inline-flex min-h-11 flex-none items-center rounded-full border px-3.5 text-sm font-semibold",
                on ? "border-ink bg-ink text-white" : "border-line-strong bg-surface",
              )}
            >
              {o.name}
              {o.isPrimary && <span aria-label="(using this one)"> ★</span>}
            </Link>
          );
        })}
      </nav>

      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-sm font-semibold text-ink-2">Name</span>
          <input
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            className="min-h-11 rounded-xl border border-line-strong bg-surface px-3 text-[15px]"
          />
        </label>

        {lineup.supportsTypewriter && (
          <div role="group" aria-label="Rotation system" className="grid grid-cols-2 gap-1 rounded-xl bg-[#ebebe6] p-1">
            {(["standard", "typewriter"] as const).map((sy) => (
              <button
                key={sy}
                type="button"
                aria-pressed={system === sy}
                onClick={() => switchSystem(sy)}
                className={cx(
                  "min-h-11 rounded-lg text-sm",
                  system === sy ? "bg-surface font-bold text-ink" : "font-semibold text-ink-2",
                )}
              >
                {sy === "standard" ? `Standard ${format.label.split("· ")[1] ?? ""}`.trim() : "Single middle"}
              </button>
            ))}
          </div>
        )}

        {system === "typewriter" && (
          <p className="rounded-xl bg-accent-tint px-3 py-2.5 text-[13px] leading-snug text-accent-ink">
            <strong>{(netMiddle && slots[netMiddle] && nameOf(slots[netMiddle] ?? "")) || "Your middle"}</strong> stays
            at the net: when the rotation takes them to the back row, they trade places with the libero.{" "}
            {lineup.allowTypewriter
              ? "Allowed for this event."
              : "This event doesn't allow it yet: turn on single middle in Edit event, under Format."}
          </p>
        )}

        {cycle > 1 && (
          <div className="flex flex-col gap-1.5">
            <span id="start-rotation" className="text-sm font-semibold text-ink-2">
              Starting rotation
            </span>
            <div
              role="group"
              aria-labelledby="start-rotation"
              className={cx("grid gap-1 rounded-xl bg-[#ebebe6] p-1", cycle === 6 ? "grid-cols-6" : "grid-cols-4")}
            >
              {Array.from({ length: cycle }, (_, i) => i + 1).map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={start === n}
                  aria-label={`Rotation ${n}${startsAt(n) ? `: ${startsAt(n)}` : ""}`}
                  onClick={() => pickStart(n)}
                  className={cx(
                    "min-h-11 rounded-lg text-sm",
                    start === n ? "bg-surface font-bold text-ink" : "font-semibold text-ink-2",
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
            {startsAt(start) && (
              <span className="text-xs text-muted">Starts with the {startsAt(start)?.toLowerCase()}.</span>
            )}
          </div>
        )}
      </div>

      {/* Serve order: where everyone stands in rotation 1, from right back going counter-clockwise. */}
      {order.length > 0 && (
        <section aria-labelledby="order" className="flex flex-col gap-2">
          <div className="flex flex-col">
            <h2 id="order" className="font-display text-lg font-semibold">
              Order
            </h2>
            <span className="text-xs text-muted">
              From right back, going counter-clockwise. Everyone moves one spot clockwise each rotation.
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">{order.map((d, i) => tile(d, undefined, true, i + 1))}</div>
        </section>
      )}

      {/* Court */}
      <section aria-label="Court" className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-semibold text-ink-2" aria-live="polite">
            Rotation {r + 1}
            {r + 1 === start ? " (start)" : ""}
            {server ? ` · ${(slots[server] && nameOf(slots[server] ?? "")) || byKey.get(server)?.label} serves` : ""}
          </span>
          <span className="flex gap-1.5">
            <button
              type="button"
              aria-label="Previous rotation"
              onClick={() => setRotation(rotation - 1)}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-line-strong bg-surface"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5" />
              </svg>
            </button>
            <button
              type="button"
              aria-label="Next rotation"
              onClick={() => setRotation(rotation + 1)}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-line-strong bg-surface"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="M21 12a9 9 0 1 1-3-6.7M21 4v5h-5" />
              </svg>
            </button>
          </span>
        </div>

        <div className="flex flex-col gap-2 rounded-2xl bg-court px-2.5 pb-3">
          <div
            aria-hidden="true"
            className="-mx-2.5 h-2.5 rounded-t-2xl border-b-[3px] border-ink bg-[repeating-linear-gradient(90deg,var(--color-ink)_0_2px,transparent_2px_8px)]"
          />
          <span className="text-center text-[11px] font-bold tracking-wider text-[#5b3a0e]">NET · FRONT ROW</span>
          {format.onCourt === 6 ? (
            <>
              <div className="grid grid-cols-3 gap-2">{FRONT.map(zoneTile)}</div>
              <div aria-hidden="true" className="my-0.5 border-t-2 border-dashed border-[#5b3a0e]/50" />
              <div className="grid grid-cols-3 gap-2">{BACK.map(zoneTile)}</div>
            </>
          ) : (
            <div className={cx("grid gap-2", format.onCourt === 2 ? "grid-cols-2" : "grid-cols-2")}>
              {Array.from({ length: format.onCourt }, (_, i) => format.onCourt - i).map(zoneTile)}
            </div>
          )}
          {libero && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold tracking-wider text-[#5b3a0e]">LIBERO</span>
              {tile(libero, undefined, true)}
              <span className="text-[11px] text-[#5b3a0e]">
                {liberoFor
                  ? `in for ${(slots[liberoFor] && nameOf(slots[liberoFor] ?? "")) || byKey.get(liberoFor)?.label} this rotation`
                  : "swaps for the back-row middle"}
              </span>
            </div>
          )}
        </div>
      </section>

      {/* Bench */}
      <section aria-labelledby="pool" className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="pool" className="font-display text-lg font-semibold">
            Bench &amp; available
          </h2>
          <span className="text-xs text-muted" aria-live="polite">
            {selected ? "Now tap a spot on the court" : "Tap a player, then a spot"}
          </span>
        </div>
        {selectedOnCourt && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-accent-tint px-3 py-2 text-sm text-accent-ink">
            <span>
              <strong>{nameOf(selected ?? "")}</strong> is selected: tap another spot to move or swap.
            </span>
            <button
              type="button"
              className={btn.secondary}
              onClick={() => {
                setSlots(clearSlot(slots, selectedOnCourt));
                setSelected(null);
              }}
            >
              Send to bench
            </button>
            <button type="button" className={btn.quiet} onClick={() => setSelected(null)}>
              Cancel
            </button>
          </div>
        )}
        {bench.length ? (
          <div className="flex flex-wrap gap-2">
            {bench.map((p) => {
              const on = selected === p.id;
              const maybe = p.status !== "in";
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setSelected(on ? null : p.id)}
                  className={cx(
                    "inline-flex min-h-11 items-center gap-1.5 rounded-full border-2 px-3.5 text-sm",
                    on
                      ? "border-accent bg-accent text-white"
                      : maybe
                        ? "border-dashed border-[#8a8f99] bg-surface"
                        : "border-line-strong bg-surface",
                  )}
                >
                  <span className="font-bold">{p.name}</span>
                  <span className="text-xs opacity-80">
                    {p.positions.join("/") || "any"}
                    {maybe ? ` · ${p.status === "invited" ? "no answer" : p.status}` : ""}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-sm text-muted">Everyone who&apos;s in or maybe is on the court.</p>
        )}
      </section>

      {/* Checks */}
      <section
        aria-labelledby="checks"
        className="flex flex-col gap-2 rounded-2xl border border-line bg-surface px-3.5 py-3"
      >
        <h2 id="checks" className="text-[13px] font-bold tracking-wide text-ink-2 uppercase">
          Checks
        </h2>
        <ul className="flex flex-col gap-1.5 text-sm">
          {checks.map((c) => (
            <li key={c.text} className="flex items-start gap-2">
              <span aria-hidden="true" className={c.level === "warn" ? "font-bold text-warn" : "text-accent"}>
                {c.level === "warn" ? "⚠" : "ⓘ"}
              </span>
              <span>{c.text}</span>
            </li>
          ))}
          {!checks.some((c) => c.level !== "info") && (
            <li className="flex items-start gap-2">
              <span aria-hidden="true" className="text-accent">
                ✓
              </span>
              <span>Everyone is confirmed and in a listed position.</span>
            </li>
          )}
        </ul>
      </section>

      {/* Save */}
      {saved && !dirty && !error && (
        <div
          role="status"
          className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom)+0.5rem)] lg:bottom-4 z-10 flex items-center justify-between gap-2 rounded-2xl border border-accent bg-accent-tint p-2 pl-4 text-sm font-semibold text-accent-ink shadow-lg"
        >
          Saved
          {saved.activityId && (
            <button
              type="button"
              className={btn.secondary}
              disabled={saving}
              onClick={() => saved.activityId && undoSave(saved.activityId)}
            >
              Undo
            </button>
          )}
        </div>
      )}
      {(dirty || error) && (
        <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom)+0.5rem)] lg:bottom-4 z-10 flex flex-col gap-2 rounded-2xl border border-line bg-surface/95 p-2 shadow-lg backdrop-blur">
          {error && (
            <p role="alert" className="rounded-xl bg-warn-tint px-3 py-2 text-sm font-medium text-warn-ink">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" className={cx(btn.primary, "flex-1")} disabled={saving || !dirty} onClick={save}>
              {saving ? "Saving…" : "Save lineup"}
            </button>
            <button type="button" className={btn.secondary} disabled={saving} onClick={discard}>
              Discard
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
