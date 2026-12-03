import { POSITION_LABELS, POSITIONS, type Position } from "@/domain/formats";

/**
 * Positions as checkboxes in preference order. Ranking is the order picked
 * for new people; on edit, already-chosen positions keep their order first.
 * (A drag-free ranking UI keeps this usable by agents and screen readers.)
 */
export function PositionPicker({ value = [] }: { value?: readonly Position[] }) {
  const ordered = [...value, ...POSITIONS.filter((p) => !value.includes(p))];
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-semibold text-ink-2">Positions, best first</legend>
      <div className="flex flex-wrap gap-1.5">
        {ordered.map((p) => (
          <label
            key={p}
            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-line-strong bg-surface px-3 text-sm font-semibold has-checked:border-accent has-checked:bg-accent-tint has-checked:text-accent-ink"
          >
            <input
              type="checkbox"
              name="positions"
              value={p}
              defaultChecked={value.includes(p)}
              className="accent-accent"
            />
            {p} <span className="font-normal text-muted">{POSITION_LABELS[p]}</span>
          </label>
        ))}
      </div>
      <span className="text-xs text-muted">
        Checked positions are saved in the order shown. Empty = plays anywhere.
      </span>
    </fieldset>
  );
}
