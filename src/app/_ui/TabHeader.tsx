import { Suspense, type ReactNode } from "react";
import { requireCrew } from "@/lib/session";
import { CrewSwitcher } from "./CrewSwitcher";

/**
 * The header of the five bottom-bar tabs: crew on the left, the page's action
 * on the right, the title below. Every tab draws the same rows at the same
 * heights, so switching tabs doesn't move the title. It renders outside the
 * page's <Suspense>, so it is in the prefetched shell and paints on tap; only
 * the crew name waits for the session.
 */
export function TabHeader({
  title,
  actions,
  switcher = false,
}: {
  title: ReactNode;
  actions?: ReactNode;
  /** Home picks the crew here when the account has several (ADR 0012). */
  switcher?: boolean;
}) {
  return (
    <header className="flex flex-col gap-3 px-5 pt-5 pb-3">
      <div className="flex min-h-11 items-center justify-between gap-2">
        <Suspense fallback={<span />}>
          <Crew switcher={switcher} />
        </Suspense>
        {actions}
      </div>
      <h1 className="font-display text-[34px] leading-[1.05] font-bold tracking-tight">{title}</h1>
    </header>
  );
}

async function Crew({ switcher }: { switcher: boolean }) {
  const { crew, memberships } = await requireCrew();
  if (switcher && memberships.length > 1) {
    // Keyed by crew: Next keeps this page mounted across navigations and the select would
    // keep the last choice, naming a crew other than the one shown (defaultValue only seeds it).
    return <CrewSwitcher key={crew.crewId} current={crew.crewId} crews={memberships} />;
  }
  return <p className="min-w-0 truncate text-sm font-semibold text-ink-2">{crew.label}</p>;
}
