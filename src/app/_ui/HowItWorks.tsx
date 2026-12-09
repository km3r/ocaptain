import type { ReactNode } from "react";

/**
 * The rest of a card's explanation, folded (complexity review 2026-12-09 §5.4): a card says what it is in one
 * line, and anything longer goes here.
 */
export function HowItWorks({ children, label = "How this works" }: { children: ReactNode; label?: string }) {
  return (
    <details className="text-[13px] text-ink-2">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold">{label}</summary>
      <div className="flex flex-col gap-2 pb-2">{children}</div>
    </details>
  );
}
