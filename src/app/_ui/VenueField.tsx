"use client";
/**
 * The venue picker on the event and series forms, with "+ New venue…"
 * (complexity review 2.2): picking it swaps the select for name and address,
 * "Add venue" creates it (create_venue) and selects it, and the rest of the
 * form stays as it was. Without JavaScript it's a plain select.
 */
import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { addVenueAction } from "@/app/actions";
import { btn, Field, inputClass, selectClass } from "./ui";

const NEW = "__new";
const noSubscribe = () => () => {};

export interface VenueOption {
  id: string;
  name: string;
}

export function VenueField({
  venues,
  value,
  onChange,
  label = "Venue",
  noneLabel = "None",
}: {
  venues: readonly VenueOption[];
  value: string;
  onChange: (id: string) => void;
  label?: string;
  noneLabel?: string;
}) {
  const [added, setAdded] = useState<VenueOption[]>([]);
  const [adding, setAdding] = useState(false);
  // "+ New venue…" needs JavaScript: without it, the select stays plain.
  const hydrated = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const nameRef = useRef<HTMLInputElement>(null);
  const selectRef = useRef<HTMLSelectElement>(null);
  const justAdded = useRef(false);

  const all = [...venues, ...added.filter((a) => !venues.some((v) => v.id === a.id))].sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  // A half-added venue shouldn't be dropped silently when the form is sent.
  useEffect(() => {
    nameRef.current?.setCustomValidity(name.trim() ? "Tap Add venue first, or Cancel." : "");
  }, [name, adding]);

  const add = () => {
    const n = name.trim();
    if (!n) {
      setError("Give the venue a name.");
      nameRef.current?.focus();
      return;
    }
    const same = all.find((v) => v.name.toLocaleLowerCase() === n.toLocaleLowerCase());
    if (same) return done(same);
    const crew = nameRef.current?.closest<HTMLElement>("[data-crew]")?.dataset.crew;
    start(async () => {
      const r = await addVenueAction(crew, n, address);
      if ("error" in r) setError(r.error);
      else done(r.venue);
    });
  };

  // The form's draft and "More options" listen for change events, which picking it in code doesn't send.
  useEffect(() => {
    if (!justAdded.current || !selectRef.current) return;
    justAdded.current = false;
    selectRef.current.dispatchEvent(new Event("change", { bubbles: true }));
  });

  const done = (v: VenueOption) => {
    setAdded((a) => (a.some((x) => x.id === v.id) ? a : [...a, v]));
    justAdded.current = true;
    setName("");
    setAddress("");
    setError(null);
    setAdding(false);
    onChange(v.id);
  };

  if (adding)
    return (
      <fieldset className="flex flex-col gap-3 rounded-2xl border border-line-strong p-3">
        <legend className="px-1 text-sm font-semibold text-ink-2">New venue</legend>
        {/* The form still sends the venue it had until this one is added. */}
        <input type="hidden" name="venue" value={value} />
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-ink-2">Name</span>
          <input
            ref={nameRef}
            autoFocus
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
            placeholder="Northside Gym"
            className={inputClass}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-ink-2">Address</span>
          <input
            value={address}
            maxLength={200}
            onChange={(e) => setAddress(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
            placeholder="Optional"
            className={inputClass}
          />
        </label>
        {error && (
          <p role="alert" className="rounded-xl bg-warn-tint px-3 py-2 text-sm font-medium text-warn-ink">
            {error}
          </p>
        )}
        <div className="flex gap-2 *:flex-1">
          <button
            type="button"
            onClick={() => {
              setName("");
              setAddress("");
              setError(null);
              setAdding(false);
            }}
            className={btn.secondary}
          >
            Cancel
          </button>
          <button type="button" disabled={pending} onClick={add} className={btn.primary}>
            {pending ? "Adding…" : "Add venue"}
          </button>
        </div>
      </fieldset>
    );

  return (
    <Field label={label}>
      <select
        ref={selectRef}
        name="venue"
        value={value}
        onChange={(e) => (e.target.value === NEW ? setAdding(true) : onChange(e.target.value))}
        className={selectClass}
      >
        <option value="">{noneLabel}</option>
        {all.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
          </option>
        ))}
        {hydrated && <option value={NEW}>+ New venue…</option>}
      </select>
    </Field>
  );
}

/** A VenueField that keeps its own value, for forms with nothing else that sets the venue. */
export function OwnVenueField({
  venues,
  defaultValue,
  ...rest
}: {
  venues: readonly VenueOption[];
  defaultValue: string;
  label?: string;
  noneLabel?: string;
}) {
  const [value, setValue] = useState(defaultValue);
  return <VenueField venues={venues} value={value} onChange={setValue} {...rest} />;
}
