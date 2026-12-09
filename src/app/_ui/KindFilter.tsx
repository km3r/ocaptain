import Link from "next/link";
import type { EventSummary } from "@/core/commands";
import { cx, kindLabel } from "./ui";

export const KINDS: EventSummary["kind"][] = ["league", "tournament", "pickup", "open_gym"];

/**
 * All · League · Tournament · Pickup · Open gym, as links (Home and Events). The pills look small so they
 * don't crowd the list (complexity review 2026-12-09 §3.6), but each link is still 44px tall to tap.
 */
export function KindFilter({
  kind,
  hrefFor,
  inset = 5,
}: {
  kind: EventSummary["kind"] | undefined;
  hrefFor: (k: EventSummary["kind"] | undefined) => string;
  /**
   * The container's right padding (Tailwind units). The row scrolls out to the
   * screen edge by exactly that much; more would widen the page, and phones then
   * zoom out and drop the fixed tab bar.
   */
  inset?: 4 | 5;
}) {
  return (
    <nav
      aria-label="Filter by kind"
      className={cx("pill-row -my-1.5 flex gap-1 overflow-x-auto", inset === 4 ? "-mr-4 pr-4" : "-mr-5 pr-5")}
    >
      {[undefined, ...KINDS].map((k) => {
        const on = k === kind;
        return (
          <Link
            key={k ?? "all"}
            href={hrefFor(k)}
            aria-current={on ? "true" : undefined}
            className="group inline-flex h-11 min-w-11 flex-none items-center justify-center rounded-full"
          >
            <span
              className={cx(
                "inline-flex h-7 items-center rounded-full border px-2.5 text-xs font-semibold",
                on ? "border-ink bg-ink text-white" : "border-line-strong bg-surface group-hover:border-ink",
              )}
            >
              {k ? kindLabel(k) : "All"}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
