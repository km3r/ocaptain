"use client";
import { btn } from "@/app/_ui/ui";

/** The offline page is shown in place of the page asked for, so retrying is a reload. */
export function RetryButton() {
  return (
    <button type="button" className={btn.primary} onClick={() => window.location.reload()}>
      Try again
    </button>
  );
}
