"use client";
import { useSyncExternalStore } from "react";
import { Field, selectClass } from "./ui";

const noop = () => () => {};
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
/**
 * The browser's own list of zones, once (useSyncExternalStore needs the same array each time). Node's list
 * differs from Safari's, so the server renders only the chosen zone and this fills in after hydration:
 * rendering Node's list on the server broke hydration on iPhones (React error #418).
 */
let zoneList: readonly string[] | undefined;
const browserZones = () => (zoneList ??= Intl.supportedValuesOf("timeZone"));
const noZones = (): readonly string[] => [];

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
  const zones = useSyncExternalStore(noop, browserZones, noZones);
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
