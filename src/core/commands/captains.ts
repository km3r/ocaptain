/**
 * Captains (ADR 0011): the captain on their own people list, co-captains by
 * invite link, and accounts on people. Joining with an invite and claiming a
 * player link are account-level (core/account.ts): whoever does them isn't
 * acting in the crew yet.
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { getProfile } from "../community";
import { dropPushSubscriptions } from "../push";
import * as s from "@/db/schema";
import { INVITE_TTL_MS, inviteHash, inviteStatus, inviteUrl, MAX_OPEN_INVITES, newInviteToken } from "../invites";
import {
  actorUserId,
  CommandError,
  defineConsequential,
  defineWrite,
  requireScope,
  type Queryable,
  type RunContext,
} from "./core";
import { resolvePerson } from "./resolve";
import { personRef, positions } from "./schemas";
import { personView } from "./views";

export type OrganizerRole = "owner" | "organizer";

/** The acting account, or forbidden: players and the system have none. */
function requireAccount(ctx: RunContext, what: string): string {
  const userId = actorUserId(ctx.actor);
  if (!userId) throw new CommandError("forbidden", `${what} needs an organizer's account.`);
  return userId;
}

export async function roleOf(db: Queryable, crewId: string, userId: string): Promise<OrganizerRole | null> {
  const [m] = await db
    .select({ role: s.crewMembers.role })
    .from(s.crewMembers)
    .where(and(eq(s.crewMembers.crewId, crewId), eq(s.crewMembers.userId, userId)));
  return m?.role ?? null;
}

async function userName(db: Queryable, userId: string): Promise<string> {
  const [u] = await db.select({ name: s.user.name }).from(s.user).where(eq(s.user.id, userId));
  if (!u) throw new CommandError("not_found", "Account not found.");
  return u.name;
}

async function myPerson(db: Queryable, crewId: string, userId: string) {
  const [p] = await db
    .select()
    .from(s.people)
    .where(and(eq(s.people.crewId, crewId), eq(s.people.userId, userId)));
  return p;
}

// ── The captain on the people list ───────────────────────────────────────

export const addMe = defineWrite({
  name: "add_me",
  title: "Add me to the people list",
  description:
    "Put the organizer you act for on the crew's people list, so they can be RSVP'd, put in lineups and split costs like anyone, and see their games at /me. With `person` (needs the admin scope), marks an existing person as them instead of adding a new one: they then see that person's games and money at /me, and their answers there show in activity as '<person> (signed in as <them>)'. Fails if they're already on the list.",
  scope: "schedule",
  idempotent: false,
  destructive: false,
  input: z.object({
    person: personRef.optional().describe("An existing person who is you; omit to add a new person with your name"),
    positions: positions.optional().describe("For a new person: ranked positions, best first"),
  }),
  async run(ctx, input) {
    const userId = requireAccount(ctx, "Adding yourself");
    const mine = await myPerson(ctx.db, ctx.crewId, userId);
    if (mine)
      throw new CommandError(
        "conflict",
        `You're already on the list as ${mine.name}${mine.archivedAt ? " (archived; restore them instead)" : ""}.`,
        { personId: mine.id },
        `See get_person "${mine.id}".`,
      );
    if (input.person) {
      requireScope(ctx, "admin", "Marking an existing person as you");
      const p = await resolvePerson(ctx.db, ctx.crewId, input.person);
      if (p.userId)
        throw new CommandError("conflict", `${p.name} is already linked to someone's account.`, { personId: p.id });
      const [updated] = await ctx.db.update(s.people).set({ userId }).where(eq(s.people.id, p.id)).returning();
      if (!updated) throw new Error("update returned no row");
      return {
        result: personView(updated, ctx),
        summary: `Marked ${p.name} as their own account`,
        undo: { personId: p.id, userId, created: false },
      };
    }
    // What they go by on their profile (ADR 0017), else the account name.
    const profile = await getProfile(ctx.db, userId);
    const name = profile.displayName;
    const clash = await ctx.db.query.people.findFirst({
      where: and(eq(s.people.crewId, ctx.crewId), isNull(s.people.archivedAt), eq(s.people.name, name)),
    });
    if (clash)
      throw new CommandError(
        "conflict",
        `${clash.name} is already on the list. If that's you, choose them instead of adding someone new.`,
        { existingId: clash.id },
        `Call add_me with person "${clash.id}" if that's them.`,
      );
    const [p] = await ctx.db
      .insert(s.people)
      .values({
        crewId: ctx.crewId,
        name,
        positions: input.positions ?? profile.positions,
        paymentHandle: profile.paymentHandle,
        showPaymentHandle: profile.paymentHandle ? profile.showPaymentHandle : false,
        userId,
      })
      .returning();
    if (!p) throw new Error("insert returned no row");
    return {
      result: personView(p, ctx),
      summary: `Added themselves to the people list as ${p.name}`,
      undo: { personId: p.id, userId, created: true },
    };
  },
  async undo(ctx, data) {
    const { personId, userId, created } = z
      .object({ personId: z.string(), userId: z.string(), created: z.boolean() })
      .parse(data);
    const p = await resolvePerson(ctx.db, ctx.crewId, personId);
    if (p.userId !== userId)
      throw new CommandError("conflict", `${p.name}'s account link changed since. Change it on their page instead.`);
    await ctx.db
      .update(s.people)
      .set({ userId: null, ...(created ? { archivedAt: p.archivedAt ?? ctx.now } : {}) })
      .where(eq(s.people.id, p.id));
    return { summary: created ? `Archived ${p.name}` : `Unlinked ${p.name}'s account` };
  },
});

export const unlinkAccount = defineWrite({
  name: "unlink_account",
  title: "Unlink a person's account",
  description:
    "Disconnect the account someone signed in with from their person (they keep the account, and their player link if they have one). Use when the wrong account claimed a person. Their history stays.",
  scope: "admin",
  idempotent: true,
  destructive: false,
  input: z.object({ person: personRef }),
  async run(ctx, input) {
    const p = await resolvePerson(ctx.db, ctx.crewId, input.person);
    if (!p.userId) return { result: personView(p, ctx), summary: `${p.name} has no account to unlink`, noop: true };
    const [updated] = await ctx.db.update(s.people).set({ userId: null }).where(eq(s.people.id, p.id)).returning();
    await dropPushSubscriptions(ctx.db, p.id, "account");
    if (!updated) throw new Error("update returned no row");
    return {
      result: personView(updated, ctx),
      summary: `Unlinked ${p.name}'s account`,
      undo: { personId: p.id, userId: p.userId },
    };
  },
  async undo(ctx, data) {
    const { personId, userId } = z.object({ personId: z.string(), userId: z.string() }).parse(data);
    const p = await resolvePerson(ctx.db, ctx.crewId, personId);
    const other = await myPerson(ctx.db, ctx.crewId, userId);
    if (p.userId || other)
      throw new CommandError("conflict", `That account is linked to someone in the crew again. Leave it as it is.`);
    await ctx.db.update(s.people).set({ userId }).where(eq(s.people.id, p.id));
    return { summary: `Relinked ${p.name}'s account` };
  },
});

// ── Co-captains ──────────────────────────────────────────────────────────

export interface CoCaptainInvite {
  inviteId: string;
  /** Shown once. Send it only to the person joining: whoever opens it first gets in. */
  url: string;
  expiresAt: string;
}

async function openInvites(ctx: RunContext) {
  const rows = await ctx.db.select().from(s.crewInvites).where(eq(s.crewInvites.crewId, ctx.crewId));
  return rows.filter((i) => inviteStatus(i, ctx.now) === "open");
}

export const inviteCoCaptain = defineConsequential({
  name: "invite_co_captain",
  title: "Invite a co-captain",
  description:
    "Make a one-time link that turns whoever opens it (signed in) into a co-captain: an organizer with full access to the crew. Expires in 7 days. Returns the link once; send it only to that person (ocaptain sends nothing). Preview first, then confirm.",
  scope: "admin",
  destructive: false,
  input: z.object({}),
  async plan(ctx) {
    requireAccount(ctx, "Inviting a co-captain");
    const open = await openInvites(ctx);
    if (open.length >= MAX_OPEN_INVITES)
      throw new CommandError(
        "conflict",
        `${ctx.crew.name} already has ${open.length} unused invites. Turn one off in Settings → Captains first.`,
        undefined,
        "See get_crew for open invites, then revoke_co_captain_invite.",
      );
    return {
      targetVersion: open.length,
      changes: { expiresInDays: INVITE_TTL_MS / 86_400_000 },
      summary: `Make a one-time link that makes whoever opens it a co-captain of ${ctx.crew.name}, with full access. It works for 7 days.`,
    };
  },
  async apply(ctx) {
    const createdBy = requireAccount(ctx, "Inviting a co-captain");
    const token = newInviteToken();
    const expiresAt = new Date(ctx.now.getTime() + INVITE_TTL_MS);
    const [row] = await ctx.db
      .insert(s.crewInvites)
      .values({ crewId: ctx.crewId, tokenHash: inviteHash(token), createdBy, createdAt: ctx.now, expiresAt })
      .returning({ id: s.crewInvites.id });
    if (!row) throw new Error("insert returned no row");
    const result: CoCaptainInvite = { inviteId: row.id, url: inviteUrl(token), expiresAt: expiresAt.toISOString() };
    return { result, summary: "Made a co-captain invite link", secret: true, undo: { inviteId: row.id } };
  },
  async undo(ctx, data) {
    const { inviteId } = z.object({ inviteId: z.string() }).parse(data);
    return revoke(ctx, inviteId);
  },
});

async function revoke(ctx: RunContext, inviteId: string): Promise<{ summary: string }> {
  const [i] = await ctx.db
    .select()
    .from(s.crewInvites)
    .where(and(eq(s.crewInvites.id, inviteId), eq(s.crewInvites.crewId, ctx.crewId)));
  if (!i) throw new CommandError("not_found", "Invite not found in this crew.", undefined, "See get_crew for invites.");
  const status = inviteStatus(i, ctx.now);
  if (status === "used")
    throw new CommandError(
      "conflict",
      "That invite was already used. Remove the co-captain instead.",
      undefined,
      "Use remove_co_captain.",
    );
  if (status === "open")
    await ctx.db.update(s.crewInvites).set({ revokedAt: ctx.now }).where(eq(s.crewInvites.id, i.id));
  return { summary: "Revoked a co-captain invite" };
}

export const revokeCoCaptainInvite = defineWrite({
  name: "revoke_co_captain_invite",
  title: "Revoke a co-captain invite",
  description:
    "Turn off an unused co-captain invite link (ids from get_crew). Expired or revoked ones are left as they are.",
  scope: "admin",
  idempotent: true,
  destructive: false,
  input: z.object({ inviteId: z.string() }),
  async run(ctx, input) {
    const { summary } = await revoke(ctx, input.inviteId);
    return { result: { inviteId: input.inviteId, revoked: true }, summary };
  },
});

export const removeCoCaptain = defineConsequential({
  name: "remove_co_captain",
  title: "Remove a co-captain",
  description:
    "Take a co-captain off the crew: they lose access, and their agent tokens and agent connections for it stop working. Only the owner removes others; any co-captain can remove themselves (leave). The owner can't be removed. `organizer` is an organizer's id or exact name from get_crew. `cancelInvites` (default true) also turns off the unused co-captain invites they made; the preview says how many there are, so ask the user before keeping them. Preview first, then confirm.",
  scope: "admin",
  destructive: true,
  input: z.object({ organizer: z.string().trim().min(1), cancelInvites: z.boolean().default(true) }),
  async plan(ctx, input) {
    const me = requireAccount(ctx, "Removing a co-captain");
    const target = await resolveOrganizer(ctx, input.organizer);
    const self = target.userId === me;
    if (target.role === "owner")
      throw new CommandError(
        "forbidden",
        self
          ? "The owner can't leave the crew. Hand it to a co-captain first."
          : `${target.name} is the owner and can't be removed.`,
        undefined,
        self ? "Use transfer_ownership, then remove_co_captain for yourself." : undefined,
      );
    if (!self && (await roleOf(ctx.db, ctx.crewId, me)) !== "owner")
      throw new CommandError("forbidden", "Only the crew's owner can remove other co-captains.");
    const invites = (
      await ctx.db
        .select()
        .from(s.crewInvites)
        .where(and(eq(s.crewInvites.crewId, ctx.crewId), eq(s.crewInvites.createdBy, target.userId)))
    ).filter((i) => inviteStatus(i, ctx.now) === "open");
    const inviteIds = invites.map((i) => i.id).sort();
    const n = inviteIds.length;
    const links = n === 1 ? "1 unused invite link" : `${n} unused invite links`;
    const whose = self ? "you made" : "they made";
    return {
      targetVersion: `${target.userId}:${target.role}:${inviteIds.join(",")}`,
      changes: {
        organizer: { id: target.userId, name: target.name },
        leaving: self,
        cancelInvites: input.cancelInvites ? inviteIds : [],
        keptInvites: input.cancelInvites ? 0 : n,
      },
      summary:
        (self
          ? `Leave ${ctx.crew.name}: you lose access to it, and your agent tokens and connections for it stop working.`
          : `Remove ${target.name} as co-captain of ${ctx.crew.name}: they lose access, and their agent tokens and connections for it stop working.`) +
        (n === 0
          ? ""
          : input.cancelInvites
            ? ` The ${links} ${whose} will stop working too.`
            : ` The ${links} ${whose} will keep working: whoever opens one can join as a co-captain.`),
    };
  },
  async apply(ctx, _input, plan) {
    const { organizer, leaving, cancelInvites } = plan.changes;
    await ctx.db
      .delete(s.crewMembers)
      .where(and(eq(s.crewMembers.crewId, ctx.crewId), eq(s.crewMembers.userId, organizer.id)));
    if (cancelInvites.length > 0)
      await ctx.db
        .update(s.crewInvites)
        .set({ revokedAt: ctx.now })
        .where(
          and(
            eq(s.crewInvites.crewId, ctx.crewId),
            inArray(s.crewInvites.id, cancelInvites),
            isNull(s.crewInvites.usedAt),
            isNull(s.crewInvites.revokedAt),
          ),
        );
    // Agents they connected with OAuth: no consent, no refresh, so they stop at the next call even if
    // the person comes back later (they'd have to connect again).
    await ctx.db
      .delete(s.oauthConsent)
      .where(and(eq(s.oauthConsent.userId, organizer.id), eq(s.oauthConsent.referenceId, ctx.crewId)));
    await ctx.db
      .update(s.oauthRefreshToken)
      .set({ revoked: ctx.now })
      .where(
        and(
          eq(s.oauthRefreshToken.userId, organizer.id),
          eq(s.oauthRefreshToken.referenceId, ctx.crewId),
          isNull(s.oauthRefreshToken.revoked),
        ),
      );
    await ctx.db
      .update(s.agentTokens)
      .set({ revokedAt: ctx.now })
      .where(
        and(
          eq(s.agentTokens.crewId, ctx.crewId),
          eq(s.agentTokens.userId, organizer.id),
          isNull(s.agentTokens.revokedAt),
        ),
      );
    return {
      result: { removed: organizer, invitesCancelled: cancelInvites.length, invitesKept: plan.changes.keptInvites },
      summary: leaving ? "Left the crew" : `Removed ${organizer.name} as co-captain`,
    };
  },
});

export const transferOwnership = defineConsequential({
  name: "transfer_ownership",
  title: "Hand the crew to a co-captain",
  description:
    "The owner makes a co-captain the new owner and becomes a co-captain themselves (who can then leave). Only the owner can do this, and only the new owner can hand it back. `organizer` is a co-captain's id or exact name from get_crew. Preview first, then confirm.",
  scope: "admin",
  destructive: false,
  input: z.object({ organizer: z.string().trim().min(1) }),
  async plan(ctx, input) {
    const me = requireAccount(ctx, "Handing over the crew");
    if ((await roleOf(ctx.db, ctx.crewId, me)) !== "owner")
      throw new CommandError("forbidden", "Only the crew's owner can hand it over.");
    const target = await resolveOrganizer(ctx, input.organizer);
    if (target.userId === me) throw new CommandError("invalid_input", "You're already the owner. Pick a co-captain.");
    const myName = await userName(ctx.db, me);
    return {
      targetVersion: `${me}>${target.userId}`,
      changes: { from: { id: me, name: myName }, to: { id: target.userId, name: target.name } },
      summary: `Make ${target.name} the owner of ${ctx.crew.name}. You become a co-captain: you keep running the crew but can't remove co-captains, and only ${target.name} can hand it back.`,
    };
  },
  async apply(ctx, _input, plan) {
    const { from, to } = plan.changes;
    const member = (userId: string) => and(eq(s.crewMembers.crewId, ctx.crewId), eq(s.crewMembers.userId, userId));
    await ctx.db.update(s.crewMembers).set({ role: "owner" }).where(member(to.id));
    await ctx.db.update(s.crewMembers).set({ role: "organizer" }).where(member(from.id));
    return { result: { owner: to, previousOwner: from }, summary: `Handed the crew to ${to.name}` };
  },
});

async function resolveOrganizer(ctx: RunContext, ref: string) {
  const rows = await ctx.db
    .select({ userId: s.crewMembers.userId, role: s.crewMembers.role, name: s.user.name })
    .from(s.crewMembers)
    .innerJoin(s.user, eq(s.user.id, s.crewMembers.userId))
    .where(eq(s.crewMembers.crewId, ctx.crewId))
    .orderBy(asc(s.user.name));
  const byId = rows.find((r) => r.userId === ref);
  if (byId) return byId;
  const byName = rows.filter((r) => r.name.toLocaleLowerCase() === ref.toLocaleLowerCase());
  const [only] = byName;
  if (only && byName.length === 1) return only;
  if (byName.length > 1)
    throw new CommandError(
      "ambiguous",
      `More than one organizer is called ${ref}.`,
      undefined,
      "Pass the id from get_crew.",
    );
  throw new CommandError("not_found", `No organizer “${ref}” in this crew.`, undefined, "See get_crew for organizers.");
}
