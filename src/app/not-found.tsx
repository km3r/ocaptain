import Link from "next/link";
import { btn } from "@/app/_ui/ui";

/**
 * Shown for unknown URLs and for records outside the current crew (commands
 * report another crew's ids as not found, never as forbidden).
 */
export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 px-5 py-10">
      <p className="font-display text-2xl font-bold tracking-tight">ocaptain</p>
      <h1 className="font-display text-3xl font-bold tracking-tight">Not here</h1>
      <p className="text-ink-2">
        That page doesn&apos;t exist, or it belongs to a different crew. If you switched crews, it may be in the other
        one.
      </p>
      <Link href="/" className={btn.primary}>
        Back to this week
      </Link>
    </main>
  );
}
