import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { Chevron, PageHeader, Skeleton } from "@/app/_ui/ui";

/**
 * One Settings sub-page (complexity review 2026-12-09 §4.1): a back link to Settings and the title outside
 * <Suspense>, so they paint on tap; the content reads the session inside it.
 */
export function SettingsSubPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <PageHeader title={title} back={{ href: "/settings", label: "Settings" }} />
      <Suspense fallback={<Skeleton rows={2} heading={false} />}>{children}</Suspense>
    </>
  );
}

/** A row of the Settings list: what it is, and a one-line summary of what's there. */
export function SettingsRow({ href, title, summary }: { href: string; title: string; summary: ReactNode }) {
  return (
    <li>
      <Link href={href} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2.5 hover:bg-ground">
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold">{title}</span>
          <span className="truncate text-sm text-ink-2">{summary}</span>
        </span>
        <span className="shrink-0 text-muted">
          <Chevron />
        </span>
      </Link>
    </li>
  );
}

/** A notification kind to tick: the short label, with the detail as a quieter line (§4.2). */
export function KindChoice({
  name,
  value,
  label,
  detail,
  defaultChecked,
}: {
  name: string;
  value: string;
  label: string;
  detail: string;
  defaultChecked: boolean;
}) {
  return (
    <label className="flex min-h-11 items-start gap-2 py-1">
      <input
        type="checkbox"
        name={name}
        value={value}
        defaultChecked={defaultChecked}
        className="mt-0.5 h-5 w-5 shrink-0 accent-accent"
      />
      <span className="flex flex-col">
        <span className="font-semibold">{label}</span>
        <span className="text-[13px] text-muted">{detail}</span>
      </span>
    </label>
  );
}
