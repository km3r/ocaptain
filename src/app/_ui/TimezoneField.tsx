"use client";
import { useSyncExternalStore } from "react";
import { Field, selectClass } from "./ui";

const noop = () => () => {};
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Time zone picker, defaulting to the browser's zone (the server renders UTC until hydration). */
export function TimezoneField({
  name = "timezone",
  defaultValue,
  hint = "Event times show in this zone.",
}: {
  name?: string;
  defaultValue?: string;
  hint?: string;
}) {
  const detected = useSyncExternalStore(noop, browserZone, () => "UTC");
  const initial = defaultValue ?? detected;
  const zones = Intl.supportedValuesOf("timeZone");
  return (
    <Field label="Time zone" hint={hint}>
      {/* key: remount once the browser zone is known, so the default updates. */}
      <select key={initial} name={name} defaultValue={initial} className={selectClass}>
        {zones.includes(initial) ? null : <option value={initial}>{initial}</option>}
        {zones.map((z) => (
          <option key={z} value={z}>
            {z.replaceAll("_", " ")}
          </option>
        ))}
      </select>
    </Field>
  );
}
