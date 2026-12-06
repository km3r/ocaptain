"use client";
/**
 * A card someone can put away for good on this device ("I don't play"), kept
 * in localStorage under `id`. Shows on the server render, so it may flash once.
 */
import { useSyncExternalStore, type ReactNode } from "react";

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function Dismissible({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  const key = `ocaptain:dismissed:${id}`;
  const hidden = useSyncExternalStore(
    subscribe,
    () => window.localStorage.getItem(key) === "1",
    () => false,
  );
  if (hidden) return null;
  return (
    <div className="flex flex-col gap-1">
      {children}
      <button
        type="button"
        className="min-h-11 self-end px-2 text-[13px] font-semibold text-ink-2 underline underline-offset-4"
        onClick={() => {
          window.localStorage.setItem(key, "1");
          listeners.forEach((fn) => fn());
        }}
      >
        {label}
      </button>
    </div>
  );
}
