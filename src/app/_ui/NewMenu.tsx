import Link from "next/link";
import { btn, cx } from "./ui";

/** "+ New": an event or a series. The same button on Home and Events. */
export function NewMenu() {
  return (
    <details className="relative flex-none">
      <summary className={cx(btn.primary, "list-none [&::-webkit-details-marker]:hidden")}>
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          aria-hidden="true"
        >
          <path d="M12 5v14M5 12h14" />
        </svg>
        New
      </summary>
      <div className="absolute right-0 z-20 mt-1 flex w-48 flex-col rounded-xl border border-line bg-surface p-1 shadow-lg">
        <Link
          href="/events/new"
          className="flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold hover:bg-ground"
        >
          Event
        </Link>
        <Link
          href="/series/new"
          className="flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold hover:bg-ground"
        >
          Series (league, weekly)
        </Link>
      </div>
    </details>
  );
}
