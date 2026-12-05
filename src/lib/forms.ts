/** FormData → command input. Empty strings mean "not given" (or null where clearing is allowed). */
export type FormState = {
  error?: string;
  ok?: string;
  /** Consequential actions: what will happen, and the token to confirm it. */
  preview?: {
    summary: string;
    token: string;
    lines?: string[];
    /** The exact params that were previewed; the confirm form must resend them (the token is bound to them). */
    echo: Record<string, string>;
  };
  /** A value shown once and never again (a new agent token). */
  secret?: string;
  /** Event · Add people: names that aren't in the crew yet, offered as one "add them" tap. */
  unknown?: { names: string[]; status: string };
} | null;

/**
 * The crew a page shows, stamped on every form submitted from it (CrewScope).
 * Server actions act in that crew, not whichever crew the account switched to
 * since in another tab (src/lib/session.ts, actingCrew).
 */
export const CREW_FIELD = "_crew";

export function crewStamp(fd: FormData): string | undefined {
  const v = fd.get(CREW_FIELD);
  return typeof v === "string" && v ? v : undefined;
}

/**
 * Only same-site paths, so a crafted ?next= can't bounce people elsewhere.
 * Parsed the way a browser will, not pattern-matched: browsers drop tabs and
 * newlines and read "/\host" like "//host", so "/<tab>/evil.example" is off-site.
 * Control characters and backslashes are refused outright.
 */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || /[\x00-\x1f\x7f\\]/.test(next)) return "/";
  const base = "https://same.invalid";
  try {
    const u = new URL(next, base);
    return u.origin === base ? u.pathname + u.search + u.hash : "/";
  } catch {
    return "/";
  }
}

export function str(fd: FormData, key: string): string | undefined {
  const v = fd.get(key);
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t === "" ? undefined : t;
}

/** For update forms: an empty field clears the value. */
export function strOrNull(fd: FormData, key: string): string | null | undefined {
  if (!fd.has(key)) return undefined;
  return str(fd, key) ?? null;
}

/** A whole number, or NaN (which the command's schema reports) for anything else: "2.5" isn't quietly 2. */
export function int(fd: FormData, key: string): number | undefined {
  const v = str(fd, key);
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isInteger(n) ? n : Number.NaN;
}

export function intOrNull(fd: FormData, key: string): number | null | undefined {
  if (!fd.has(key)) return undefined;
  return int(fd, key) ?? null;
}

export const bool = (fd: FormData, key: string) => fd.get(key) === "on" || fd.get(key) === "true";

export const all = (fd: FormData, key: string) =>
  fd
    .getAll(key)
    .filter((v): v is string => typeof v === "string" && v.trim() !== "")
    .map((v) => v.trim());
