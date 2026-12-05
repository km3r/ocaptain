import Link from "next/link";
import type { EventSummary } from "@/core/commands";
import { cx, kindLabel } from "./ui";

export const KINDS: EventSummary["kind"][] = ["league", "tournament", "pickup", "open_gym"];

/** All · League · Tournament · Pickup · Open gym, as links (Home and Events). */
export function KindFilter({
  kind,
  hrefFor,
}: {
  kind: EventSummary["kind"] | undefined;
  hrefFor: (k: EventSummary["kind"] | undefined) => string;
}) {
  return (
    <nav aria-label="Filter by kind" className="pill-row -mr-5 flex gap-1.5 overflow-x-auto pr-5">
      {[undefined, ...KINDS].map((k) => {
        const on = k === kind;
        return (
          <Link
            key={k ?? "all"}
            href={hrefFor(k)}
            aria-current={on ? "true" : undefined}
            className={cx(
              "inline-flex h-11 flex-none items-center rounded-full border px-3.5 text-[13px] font-semibold",
              on ? "border-ink bg-ink text-white" : "border-line-strong bg-surface",
            )}
          >
            {k ? kindLabel(k) : "All"}
          </Link>
        );
      })}
    </nav>
  );
}
