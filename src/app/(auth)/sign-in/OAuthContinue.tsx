"use client";
import { useSearchParams } from "next/navigation";

/**
 * When an agent's OAuth flow sends the organizer here to sign in, the page's
 * signed query must go back with the sign-in so the flow resumes
 * (@better-auth/oauth-provider reads `oauth_query`).
 */
export function OAuthContinue() {
  const params = useSearchParams();
  if (!params.has("sig")) return null;
  return (
    <>
      <input type="hidden" name="oauth_query" value={params.toString()} />
      <p className="rounded-xl bg-accent-tint px-3 py-2 text-sm text-accent-ink">
        Sign in to connect an agent to ocaptain. You&apos;ll choose the crew and what it can do next.
      </p>
    </>
  );
}
