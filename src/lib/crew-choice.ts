/**
 * Which crew a captain acts in (ADR 0012), as pure decisions, so they're
 * unit-tested apart from cookies and sessions. `session.ts` reads the inputs.
 */

interface HasCrew {
  crewId: string;
}

/** The crew pages show: the one the crew cookie names, if still a member, else the first. */
export function currentCrew<M extends HasCrew>(memberships: readonly M[], cookie: string | undefined): M | undefined {
  return memberships.find((m) => m.crewId === cookie) ?? memberships[0];
}

/**
 * The crew a form writes to: the crew stamped on it (the page it came from), not the
 * current one. `null` when the stamp names a crew this account isn't in (removed since,
 * or made up): the write is refused rather than landing in another crew.
 */
export function stampedCrew<M extends HasCrew>(
  memberships: readonly M[],
  current: M,
  stamp: string | undefined,
): M | null {
  if (!stamp || stamp === current.crewId) return current;
  return memberships.find((m) => m.crewId === stamp) ?? null;
}

/**
 * The crew a page about one record shows it in: the record's own crew when the account
 * is in it, without switching; otherwise the current crew (where the record won't be found).
 */
export function crewForRecord<M extends HasCrew>(
  memberships: readonly M[],
  current: M,
  holder: string | null | undefined,
): M {
  if (!holder || holder === current.crewId) return current;
  return memberships.find((m) => m.crewId === holder) ?? current;
}
