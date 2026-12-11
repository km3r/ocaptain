/**
 * Every public way in that takes input has a rate limit (ADR 0009; CLAUDE.md: "New public paths that
 * take input need a limit"). Better Auth limits only its own HTTP routes, so this reads the source:
 * a route, public page or server action passes if it (or a helper in its file, or a file it imports)
 * calls `overLimit` / `limitResponse`, or if it only runs for a signed-in account or a crew session.
 * Anything else must be on the allow list below, with the reason.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const APP = resolve(__dirname);
const LIMIT = /\b(overLimit|limitResponse)\(/;
/** Calls that mean "only for someone signed in, or a crew's captain" (session.ts, run.ts). */
const GATE = /\b(requireUser|requireCrew|requireCrewAt|requirePlayer|actingCrew|write)\(/;

/** Routes that take no input worth limiting, or are protected another way. */
const ALLOWED_ROUTES: Record<string, string> = {
  ".well-known/oauth-authorization-server/[[...path]]/route.ts": "static OAuth metadata",
  ".well-known/oauth-protected-resource/[[...path]]/route.ts": "static OAuth metadata",
  "api/auth/[...all]/route.ts": "Better Auth rate-limits its own routes; the email ones are closed (auth.ts)",
  "api/health/route.ts": "no input",
  "api/maintenance/route.ts": "needs CRON_SECRET (cron-auth.ts)",
  "api/push/route.ts": "needs CRON_SECRET (cron-auth.ts)",
  "manifest.webmanifest/route.ts": "no input beyond a cookie",
  "me/[personId]/e/[eventId]/game.ics/route.ts": "needs a session (requirePlayer)",
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}
const rel = (p: string) => relative(APP, p).replaceAll("\\", "/");
const read = (p: string) => readFileSync(p, "utf8");

/** The file plus the files it imports from inside src/app, one level deep. */
function withImports(p: string): string {
  const src = read(p);
  const imported = [...src.matchAll(/from "(\.{1,2}\/[^"]+|@\/app\/[^"]+)"/g)].flatMap(([, spec = ""]) => {
    const base = spec.startsWith("@/app/") ? join(APP, spec.slice("@/app/".length)) : resolve(dirname(p), spec);
    for (const ext of [".ts", ".tsx", "/index.ts"]) {
      try {
        return [read(base + ext)];
      } catch {
        // try the next extension
      }
    }
    return [];
  });
  return [src, ...imported].join("\n");
}

/** Top-level functions of a file by name, so an action that calls a helper is judged with the helper. */
function functionsOf(src: string): Map<string, string> {
  const out = new Map<string, string>();
  const starts = [...src.matchAll(/^(?:export )?(?:async )?function (\w+)/gm)];
  starts.forEach((m, i) => out.set(m[1] ?? "", src.slice(m.index, starts[i + 1]?.index ?? src.length)));
  return out;
}
function bodyWithHelpers(name: string, fns: Map<string, string>, seen = new Set<string>()): string {
  if (seen.has(name)) return "";
  seen.add(name);
  const body = fns.get(name) ?? "";
  const called = [...fns.keys()].filter((f) => f !== name && new RegExp(`\\b${f}\\(`).test(body));
  return [body, ...called.map((f) => bodyWithHelpers(f, fns, seen))].join("\n");
}

const all = files(APP).filter((p) => !p.endsWith(".test.ts"));

describe("rate limits on public input", () => {
  it.each(all.filter((p) => /route\.tsx?$/.test(p)).map(rel))("route %s is limited or allowed", (route) => {
    if (ALLOWED_ROUTES[route]) return;
    expect(withImports(join(APP, route)), `${route}: call limitResponse(), or allow it with a reason`).toMatch(LIMIT);
  });

  it("allows only routes that exist", () => {
    for (const route of Object.keys(ALLOWED_ROUTES)) expect(all.map(rel)).toContain(route);
  });

  // Pages that run with a token instead of a session: player links, shared links, invites.
  const tokenPages = all.filter((p) => /^(p|r|join)\//.test(rel(p)) && /(page|opengraph-image)\.tsx$/.test(p));
  it.each(tokenPages.map(rel))("token page %s is limited", (page) => {
    expect(withImports(join(APP, page))).toMatch(LIMIT);
  });

  const actionFiles = all.filter((p) => /^\s*["']use server["']/m.test(read(p)));
  const actions = actionFiles.flatMap((p) => {
    const fns = functionsOf(read(p));
    return [...read(p).matchAll(/^export async function (\w+)/gm)].map(
      ([, name = ""]) => [`${rel(p)} ${name}`, bodyWithHelpers(name, fns)] as const,
    );
  });

  it("finds the server actions", () => {
    expect(actions.length).toBeGreaterThan(50);
  });

  it.each(actions)("action %s is limited or needs a session", (name, body) => {
    // Signing out takes no input.
    if (name.endsWith(" signOutAction")) return;
    expect(LIMIT.test(body) || GATE.test(body), `${name}: add overLimit(), or gate it on a session`).toBe(true);
  });
});
