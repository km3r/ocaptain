"use client";
/**
 * The fold a form keeps its less-used fields in (complexity review 2.1):
 * "More options", collapsed by default. Closed, it says in one muted line
 * what's set inside (`optionsSummary`), so an edit or a restored draft
 * doesn't hide values. It opens itself when the browser flags a field in it
 * as invalid, so the message has somewhere to show.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { optionsSummary, type OptionValues } from "./options-summary";
import { cx } from "./ui";

function valuesIn(el: HTMLElement): OptionValues {
  const v: OptionValues = {};
  for (const f of el.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
    "input[name], select[name], textarea[name]",
  )) {
    if (f instanceof HTMLInputElement && f.type === "hidden") continue;
    v[f.name] = f instanceof HTMLInputElement && f.type === "checkbox" ? f.checked : f.value;
  }
  return v;
}

export function MoreOptions({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [summary, setSummary] = useState("");
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // After the event's own handlers (a draft being applied, React state), read what the fields hold.
    const update = () => setTimeout(() => setSummary(optionsSummary(valuesIn(el))), 0);
    const open = () => {
      el.open = true;
    };
    update();
    el.addEventListener("input", update);
    el.addEventListener("change", update);
    // `invalid` doesn't bubble: listen in the capture phase.
    el.addEventListener("invalid", open, true);
    return () => {
      el.removeEventListener("input", update);
      el.removeEventListener("change", update);
      el.removeEventListener("invalid", open, true);
    };
  }, []);
  return (
    <details ref={ref} className={cx("group rounded-2xl border border-line px-4", className)}>
      <summary className="flex min-h-12 cursor-pointer flex-col justify-center py-2">
        <span className="font-semibold">More options</span>
        {summary && <span className="text-sm text-muted group-open:hidden">{summary}</span>}
      </summary>
      <div className="flex flex-col gap-3 pb-4">{children}</div>
    </details>
  );
}
