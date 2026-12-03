import type { Metadata } from "next";
import { RetryButton } from "./RetryButton";

export const metadata: Metadata = { title: "Offline", robots: { index: false } };

/** Shown by the service worker when a page can't load without a connection. Static, no data. */
export default function Offline() {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 px-5 py-10 text-center">
      <p className="font-display text-2xl font-bold tracking-tight">ocaptain</p>
      <h1 className="font-display text-[28px] leading-tight font-bold">You’re offline</h1>
      <p className="text-ink-2">Games, RSVPs and money need a connection. Try again when you’re back online.</p>
      <RetryButton />
    </main>
  );
}
