import type { ReactNode } from "react";
import type { CrewSession } from "@/lib/session";
import { crewColorAttr } from "./look";
import { SampleBanner } from "./SampleCrew";
import { cx } from "./ui";

/**
 * Wraps a crew page's content. Marks it with the crew it shows, so every
 * form inside posts that crew along (CrewStamp) and the action acts there,
 * even after a switch in another tab. For a captain of several crews it
 * also says which crew this is: two crews can share a name. Its crew
 * colour (ADR 0015) paints any crew tiles and bands inside. A sample crew
 * (ADR 0019) says so on every page, with the way out.
 */
export function CrewScope({
  session,
  tag = "above",
  children,
}: {
  session: Pick<CrewSession, "crew" | "memberships">;
  /**
   * Where to name the crew: above the page's header when the header is part
   * of this content, below it when the page draws its header outside, off
   * where the page has its own crew switcher.
   */
  tag?: "above" | "below" | false;
  children: ReactNode;
}) {
  const { crew, memberships } = session;
  return (
    <div data-crew={crew.crewId} {...crewColorAttr(crew.look.color)} className="contents">
      {crew.sample && <SampleBanner crewId={crew.crewId} />}
      {tag && memberships.length > 1 && (
        <p
          className={cx(
            "truncate px-5 text-[13px] font-semibold text-ink-2",
            tag === "above" ? "-mb-4 pt-3" : "-mt-2 pb-3",
          )}
        >
          {crew.label}
        </p>
      )}
      {children}
    </div>
  );
}
