"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "./ui";

const TABS = [
  { href: "/", label: "Home", match: (p: string) => p === "/" },
  {
    href: "/events",
    label: "Events",
    match: (p: string) => (p.startsWith("/events") || p.startsWith("/series")) && !p.endsWith("/money"),
  },
  { href: "/people", label: "People", match: (p: string) => p.startsWith("/people") },
  { href: "/money", label: "Money", match: (p: string) => p.startsWith("/money") || p.endsWith("/money") },
  { href: "/settings", label: "Settings", match: (p: string) => p.startsWith("/settings") || p === "/activity" },
];

/**
 * A bottom tab bar on phones and a left rail from `lg` up (DESIGN §6).
 * Reads the URL, so it must render inside <Suspense> (cacheComponents); NavBar(null) is the fallback.
 */
export function BottomNav() {
  return <NavBar path={usePathname()} />;
}

export function NavBar({ path }: { path: string | null }) {
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:inset-y-0 lg:bg-surface lg:right-auto lg:w-56 lg:border-t-0 lg:border-r lg:pt-6 lg:pb-0"
    >
      <p className="hidden px-7 pb-4 font-display text-xl font-bold lg:block">ocaptain</p>
      <ul className="mx-auto flex max-w-md lg:mx-0 lg:max-w-none lg:flex-col lg:gap-1 lg:px-3">
        {TABS.map((t) => {
          const active = path !== null && t.match(path);
          return (
            <li key={t.href} className="flex-1">
              <Link
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "flex min-h-14 items-center justify-center text-[13px] font-semibold lg:min-h-11 lg:justify-start lg:rounded-xl lg:px-4 lg:text-[15px]",
                  active
                    ? "text-accent underline decoration-2 underline-offset-8 lg:bg-accent-tint lg:no-underline"
                    : "text-ink-2 lg:hover:bg-ground",
                )}
              >
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
