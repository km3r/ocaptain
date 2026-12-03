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
} | null;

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

export function int(fd: FormData, key: string): number | undefined {
  const v = str(fd, key);
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : Number.NaN;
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
