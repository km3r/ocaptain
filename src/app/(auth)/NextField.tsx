"use client";
/**
 * Where to go after signing in or up (ADR 0011): back to a co-captain invite
 * or a player link. Only same-site paths; the actions check again.
 */
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { safeNext } from "@/lib/forms";

function useNext(): string | null {
  const next = useSearchParams().get("next");
  const safe = safeNext(next);
  return next && safe !== "/" ? safe : null;
}

const WHY: [RegExp, string][] = [
  [/^\/join\//, "After that, you'll join the crew as a co-captain."],
  [/^\/p\//, "Then your games are on your account, on any device."],
];

export function NextField() {
  const next = useNext();
  if (!next) return null;
  const why = WHY.find(([re]) => re.test(next))?.[1];
  return (
    <>
      <input type="hidden" name="next" value={next} />
      {why && <p className="rounded-xl bg-accent-tint px-3 py-2 text-sm text-accent-ink">{why}</p>}
    </>
  );
}

/** A link to the other auth page that keeps `next`. */
export function AuthLink({ href, children }: { href: "/sign-in" | "/sign-up"; children: ReactNode }) {
  const next = useNext();
  return (
    <Link
      href={next ? `${href}?next=${encodeURIComponent(next)}` : href}
      className="font-semibold text-accent underline underline-offset-4"
    >
      {children}
    </Link>
  );
}
