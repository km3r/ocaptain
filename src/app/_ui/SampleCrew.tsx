"use client";
/**
 * Sample crews (ADR 0019): the button on /welcome that makes one, and the banner every page of one shows.
 */
import Link from "next/link";
import { useSyncExternalStore } from "react";
import { deleteSampleAction, startSampleAction } from "@/app/sample-actions";
import { ActionForm, SubmitButton } from "./forms";
import { btn, cx } from "./ui";

const noop = () => () => {};
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * "Look around a sample crew first". The games land at the same local times in the browser's time zone; there's
 * nothing to pick, since nothing in a sample is real. Once the account has one, it opens that one instead.
 */
export function StartSample({ has }: { has: boolean }) {
  const zone = useSyncExternalStore(noop, browserZone, () => "");
  return (
    <ActionForm action={startSampleAction}>
      <input type="hidden" name="timezone" value={zone} />
      <SubmitButton className={cx(btn.secondary, "w-full")} pendingLabel="Setting it up…">
        {has ? "Open your sample crew" : "Look around a sample crew first"}
      </SubmitButton>
    </ActionForm>
  );
}

/**
 * On every page of a sample crew, above the page's own content (CrewScope). Delete asks once, in a fold, so it
 * works without JavaScript too.
 */
export function SampleBanner({ crewId }: { crewId: string }) {
  return (
    <section
      aria-label="Sample crew"
      className="mx-5 my-3 flex flex-col rounded-xl bg-accent-tint px-3 pt-2.5 text-sm text-accent-ink"
    >
      <p>
        <strong className="font-semibold">This is a sample crew.</strong> Try anything; nothing here is real.
      </p>
      <div className="flex flex-wrap items-start gap-x-5">
        <Link href="/welcome" className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">
          Start your own crew
        </Link>
        <details className="group open:flex open:basis-full open:flex-col">
          <summary className="inline-flex min-h-11 cursor-pointer list-none items-center underline underline-offset-4 group-open:order-last [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">Delete sample</span>
            <span className="hidden group-open:inline">Keep it</span>
          </summary>
          <form action={deleteSampleAction} className="flex flex-col gap-2 pt-1">
            <input type="hidden" name="crewId" value={crewId} />
            <p>Delete the sample and everything in it? You can make a new one from the start page any time.</p>
            <SubmitButton className={btn.warn} pendingLabel="Deleting…">
              Delete sample
            </SubmitButton>
          </form>
        </details>
      </div>
    </section>
  );
}
