/** Shared presentational pieces, matching the mockups canvas ("Courtside"). */
import Link from "next/link";
import { cloneElement, isValidElement, useId, type ComponentProps, type ReactNode } from "react";
import type { CoverageView, EventSummary } from "@/core/commands";

export const cx = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

const base =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-4 text-[15px] font-semibold transition-colors disabled:opacity-50";
export const btn = {
  primary: cx(base, "bg-ink text-white hover:bg-ink-2"),
  secondary: cx(base, "border border-line-strong bg-surface text-ink hover:border-ink"),
  accent: cx(base, "bg-accent text-white hover:bg-accent-ink"),
  warn: cx(base, "border border-warn bg-surface text-warn-ink hover:bg-warn-tint"),
  quiet: cx(base, "px-2 text-ink-2 underline underline-offset-4 hover:text-accent"),
};

export function Card({ className, ...p }: ComponentProps<"section">) {
  return <section className={cx("rounded-2xl border border-line bg-surface p-4", className)} {...p} />;
}

export function PageHeader({
  title,
  back,
  eyebrow,
  actions,
}: {
  title: ReactNode;
  back?: { href: string; label: string };
  eyebrow?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3 px-5 pt-5 pb-3">
      {(back || actions) && (
        <div className="flex min-h-11 items-center justify-between gap-2">
          {back ? (
            <Link
              href={back.href}
              className="-ml-1 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-ink-2"
            >
              <Chevron dir="left" /> {back.label}
            </Link>
          ) : (
            <span />
          )}
          {actions}
        </div>
      )}
      {eyebrow && <div className="text-sm font-semibold text-ink-2">{eyebrow}</div>}
      <h1 className="font-display text-[34px] leading-[1.05] font-bold tracking-tight">{title}</h1>
    </header>
  );
}

export function SectionTitle({ children, id, aside }: { children: ReactNode; id?: string; aside?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <h2 id={id} className="font-display text-xl font-semibold">
        {children}
      </h2>
      {aside && <span className="text-[13px] text-muted">{aside}</span>}
    </div>
  );
}

export function Chevron({ dir = "right" }: { dir?: "right" | "left" | "down" }) {
  const d = { right: "M9 6l6 6-6 6", left: "M15 6l-6 6 6 6", down: "M6 9l6 6 6-6" }[dir];
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

const KIND_LABEL: Record<EventSummary["kind"], string> = {
  league: "League",
  tournament: "Tournament",
  pickup: "Pickup",
  open_gym: "Open gym",
};
export const kindLabel = (k: EventSummary["kind"]) => KIND_LABEL[k];

export function KindBadge({ kind }: { kind: EventSummary["kind"] }) {
  return (
    <span className="rounded-md border border-line-strong px-1.5 py-0.5 text-[11px] font-bold tracking-wider text-ink-2 uppercase">
      {KIND_LABEL[kind]}
    </span>
  );
}

/**
 * Status = text + colour (+ icon), blue for covered, orange for short. Never colour alone. `soft`: a warning
 * worth a look, not a problem (pale orange, outlined "!").
 */
export function Chip({ ok, soft = false, children }: { ok: boolean; soft?: boolean; children: ReactNode }) {
  return (
    <span
      className={cx(
        "inline-flex h-[26px] items-center gap-1 rounded-full px-2.5 text-xs",
        ok
          ? "bg-accent-tint font-semibold text-accent-ink"
          : soft
            ? "border border-warn-line bg-warn-tint font-semibold text-warn-ink"
            : "bg-warn-chip font-bold text-warn-deep",
      )}
    >
      {ok ? (
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          aria-hidden="true"
        >
          <path d="M5 12l5 5 9-10" />
        </svg>
      ) : soft ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2.5" />
          <path d="M12 7v6.5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="12" cy="17" r="1.6" fill="currentColor" />
        </svg>
      ) : (
        // A filled circle with a "!" cut out: reads as a warning even at chip size.
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="11" fill="currentColor" />
          <path d="M12 6.5v7" stroke="white" strokeWidth="3" strokeLinecap="round" />
          <circle cx="12" cy="17.5" r="1.8" fill="white" />
        </svg>
      )}
      {children}
    </span>
  );
}

export function CoverageChips({ coverage }: { coverage: CoverageView }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {coverage.positions
        .filter((p) => !p.optional || p.have > 0)
        .map((p) => (
          // Covered only by someone's later choice: a soft warning, not "short".
          <Chip key={p.position} ok={!p.short && !p.flexOnly} soft={p.flexOnly}>
            {p.position} {p.have}/{p.need}
            {p.short ? " · short" : p.flexOnly ? " · flex" : ""}
          </Chip>
        ))}
      {coverage.anySlots && (
        <Chip ok={!coverage.anySlots.short}>
          {coverage.positions.length ? "Others" : "Players"} {coverage.anySlots.have}/{coverage.anySlots.need}
          {coverage.anySlots.short ? " · short" : ""}
        </Chip>
      )}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-2xl border border-dashed border-line-strong p-5 text-center text-sm text-muted">{children}</p>
  );
}

/** Loading placeholder. `heading={false}` where the page's real header renders outside <Suspense>. */
export function Skeleton({ rows = 3, heading = true }: { rows?: number; heading?: boolean }) {
  return (
    <div className={cx("flex flex-col gap-3 px-4", heading && "pt-6")} aria-busy="true" aria-label="Loading">
      {heading && <div className="mx-1 h-9 w-2/3 animate-pulse rounded-lg bg-line" />}
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-28 animate-pulse rounded-2xl bg-line/60" />
      ))}
    </div>
  );
}

const field =
  "min-h-11 w-full rounded-xl border border-control bg-surface px-3 text-[15px] focus:border-accent focus:outline-2 focus:outline-accent/30";
export const inputClass = field;
export const selectClass = cx(field, "pr-8");

/**
 * A labelled control. The hint sits outside the label, so it isn't read as part of the
 * control's name, and is tied to the control with aria-describedby instead.
 */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const hintId = `${useId()}-hint`;
  const control =
    hint && isValidElement<{ "aria-describedby"?: string }>(children)
      ? cloneElement(children, { "aria-describedby": hintId })
      : children;
  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold text-ink-2">{label}</span>
        {control}
      </label>
      {hint && (
        <span id={hintId} className="text-xs text-muted">
          {hint}
        </span>
      )}
    </div>
  );
}
