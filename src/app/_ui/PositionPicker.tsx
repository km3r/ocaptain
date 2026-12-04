"use client";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { POSITION_LABELS, POSITIONS, type Position } from "@/domain/formats";
import { useDraft } from "./forms";

const noop = () => () => {};

/**
 * Positions as checkboxes, ranked in the order they're ticked (first tick =
 * best), with the rank shown on each chip. Already-chosen positions keep
 * their rank on edit. A drag-free ranking UI stays usable by agents and
 * screen readers.
 *
 * Without JavaScript the checkboxes post themselves, in the order shown
 * (chosen positions first), so the form still works; once hydrated, hidden
 * inputs post the ticked order instead.
 */
export function PositionPicker({ value = [] }: { value?: readonly Position[] }) {
  const hydrated = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  const [order, setOrder] = useState<Position[]>([...value]);
  const ref = useRef<HTMLFieldSetElement>(null);
  const draft = useDraft();
  const orderRef = useRef(order);
  useLayoutEffect(() => {
    orderRef.current = order;
  });

  // The ranking lives in state, not in a named field: hand it to the form's draft directly.
  useEffect(
    () =>
      draft?.register("@positions", {
        get: () => orderRef.current,
        set: (v) => {
          if (Array.isArray(v))
            setOrder(POSITIONS.filter((p) => v.includes(p)).sort((a, b) => v.indexOf(a) - v.indexOf(b)));
        },
      }),
    [draft],
  );

  // ActionForm resets the form after a successful add; reset the ranking too.
  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const onReset = () => setOrder([...value]);
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, [value]);

  const shown = [...value, ...POSITIONS.filter((p) => !value.includes(p))];
  return (
    <fieldset ref={ref} className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-semibold text-ink-2">Positions, best first</legend>
      <div className="flex flex-wrap gap-1.5">
        {shown.map((p) => {
          const rank = order.indexOf(p) + 1;
          return (
            <label
              key={p}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-line-strong bg-surface px-3 text-sm font-semibold has-checked:border-accent has-checked:bg-accent-tint has-checked:text-accent-ink"
            >
              <input
                type="checkbox"
                name={hydrated ? undefined : "positions"}
                value={p}
                checked={rank > 0}
                onChange={(e) => {
                  const on = e.currentTarget.checked;
                  setOrder((o) => (on ? [...o.filter((x) => x !== p), p] : o.filter((x) => x !== p)));
                }}
                className="accent-accent"
              />
              {p} <span className="font-normal text-muted">{POSITION_LABELS[p]}</span>
              {hydrated && rank > 0 && (
                <span className="rounded-full bg-accent px-1.5 text-xs text-white">
                  <span className="sr-only">choice </span>
                  {rank}
                </span>
              )}
            </label>
          );
        })}
      </div>
      {hydrated && order.map((p) => <input key={p} type="hidden" name="positions" value={p} />)}
      <span className="text-xs text-muted">
        Tick them best first; the number is the order saved. None ticked = plays anywhere.
      </span>
    </fieldset>
  );
}
