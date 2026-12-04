/**
 * The port the e2e server listens on: its own per checkout folder, so e2e
 * runs from two worktrees at once never test each other's server.
 *
 * With one fixed port, a run whose build was still going found the other
 * worktree's server answering /api/health, took it for its own, and tested
 * that checkout's uncommitted code and database (a missing Switch button, a
 * conflict message that main doesn't have). `E2E_PORT` overrides it.
 */
import { createHash } from "node:crypto";

export function e2ePort(checkout: string, override = process.env.E2E_PORT): number {
  const set = Number(override);
  if (override && Number.isInteger(set) && set > 0 && set < 65_536) return set;
  const hash = createHash("sha256").update(checkout).digest().readUInt16BE(0);
  return 3100 + (hash % 900);
}
