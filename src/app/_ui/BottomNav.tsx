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
  { href: "/settings", label: "Settings", match: (p: string) => p.startsWith("/settings") },
];

/** Reads the URL, so it must render inside <Suspense> (cacheComponents); NavBar(null) is the fallback. */
export function BottomNav() {
  return <NavBar path={usePathname()} />;
}

export function NavBar({ path }: { path: string | null }) {
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
    >
      <ul className="mx-auto flex max-w-md">
        {TABS.map((t) => {
          const active = path !== null && t.match(path);
          return (
            <li key={t.href} className="flex-1">
              <Link
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "flex min-h-14 items-center justify-center text-[13px] font-semibold",
                  active ? "text-accent underline decoration-2 underline-offset-8" : "text-ink-2",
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
