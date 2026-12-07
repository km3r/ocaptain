"use client";
/**
 * What an unexpected error shows (UX review 2026-12-05 #15), instead of Next's
 * default screen: a way to try again and a way back. Never the error's text:
 * server errors arrive as a generic message with a digest for the logs.
 */
import Link from "next/link";
import { useEffect } from "react";
import { btn } from "./ui";

export function ErrorScreen({
  error,
  retry,
  back,
}: {
  error: unknown;
  retry: () => void;
  back: { href: string; label: string } | null;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  return (
    <div role="alert" className="mx-auto flex w-full max-w-md flex-col gap-4 px-5 py-10">
      <h1 className="font-display text-[28px] leading-tight font-bold">Something went wrong</h1>
      <p className="text-ink-2">
        That didn’t load. It’s usually a blip: try again. Nothing you saved before this is lost.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => retry()} className={btn.primary}>
          Try again
        </button>
        {back && (
          <Link href={back.href} className={btn.secondary}>
            {back.label}
          </Link>
        )}
      </div>
      {digest && <p className="text-xs text-muted">Reference: {digest}</p>}
    </div>
  );
}
