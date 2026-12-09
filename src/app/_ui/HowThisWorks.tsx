import type { ReactNode } from "react";
import { cx } from "./ui";

/**
 * The "How this works" fold (complexity review 5.4, CLAUDE.md "Keep screens simple"): a card explains
 * itself in one line; anything longer goes in here, collapsed.
 */
export function HowThisWorks({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <details className={cx("text-sm", className)}>
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-ink-2">How this works</summary>
      <div className="flex flex-col gap-2 pb-1 text-ink-2">{children}</div>
    </details>
  );
}
