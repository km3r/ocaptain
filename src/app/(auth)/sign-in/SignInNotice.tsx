"use client";
import { useSearchParams } from "next/navigation";

/** After a password reset, say so. */
export function SignInNotice() {
  if (!useSearchParams().has("reset")) return null;
  return (
    <p role="status" className="rounded-xl bg-accent-tint px-3 py-2 text-sm text-accent-ink">
      Password changed. Sign in with the new one.
    </p>
  );
}
