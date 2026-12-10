import { Suspense, type ReactNode } from "react";
import { requireCrew } from "@/lib/session";
import { cx } from "./ui";

/**
 * The header of the five bottom-bar tabs: crew on the left, the page's action
 * on the right, the title below. Every tab draws the same rows at the same
 * heights, so switching tabs doesn't move the title.
 *
 * Pages render it outside their <Suspense>, so it is in the prefetched shell
 * and paints on tap; only the crew name waits for the session. Home passes its
 * own `crew` (emoji, switcher) and `band`, the crew colour (ADR 0015: Home's
 * header only), so it renders inside Home's CrewScope.
 */
export function TabHeader({
  title,
  actions,
  crew,
  band = false,
}: {
  title: ReactNode;
  actions?: ReactNode;
  crew?: ReactNode;
  band?: boolean;
}) {
  return (
    <header
      className={cx(
        "flex flex-col gap-3 px-5 pt-5 pb-3",
        band && "full-bleed mb-3 bg-crew-band pb-5 [--full-bleed-color:var(--crew-band)]",
      )}
    >
      <div className="flex min-h-11 items-center justify-between gap-2">
        {crew ?? (
          <Suspense fallback={<span />}>
            <CrewName />
          </Suspense>
        )}
        {actions}
      </div>
      <h1 className="font-display text-[34px] leading-[1.05] font-bold tracking-tight">{title}</h1>
    </header>
  );
}

/** A paragraph, which the e2e crew checks look for (CrewScope's tag is one too). */
async function CrewName() {
  const { crew } = await requireCrew();
  return <p className="min-w-0 truncate text-sm font-semibold text-ink-2">{crew.label}</p>;
}
