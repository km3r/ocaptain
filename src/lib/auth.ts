/**
 * Auth (ADR 0006): Better Auth with email + password for organizers, and an
 * OAuth 2.1 authorization server for agents (@better-auth/mcp, DESIGN §11.2).
 * Players never sign in; they use player links (M4).
 *
 * Agent grants are per crew. After signing in, the organizer picks a crew on
 * /connect/crew (skipped when they have one). The choice is kept on the
 * session, becomes the consent's reference id, and is put in the access
 * token as `crew_id`. /mcp re-checks membership and consent on every call
 * (src/lib/mcp-auth.ts), so revoking takes effect at once.
 */
import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { jwt } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import { listMemberships } from "@/core/account";
import { db } from "@/db/client";
import * as s from "@/db/schema";
import { MIN_PASSWORD_LENGTH, OAUTH_SCOPES } from "./auth-config";
import { COOKIES } from "./cookie-names";
import { sendEmail } from "./email";

export const BASE_URL = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
/** The MCP endpoint's canonical URL: the OAuth resource tokens are bound to. */
export const MCP_RESOURCE = new URL("/mcp", BASE_URL).href;

async function rememberAgentCrew(sessionId: string, crewId: string | null) {
  await db().update(s.session).set({ agentCrewId: crewId }).where(eq(s.session.id, sessionId));
}

/** See `disabledPaths` below; e2e checks each answers 404. */
export const CLOSED_AUTH_PATHS = [
  "/sign-in/email",
  "/sign-up/email",
  "/request-password-reset",
  "/reset-password",
  "/change-password",
  "/update-user",
  "/change-email",
  "/delete-user",
] as const;

export const auth = betterAuth({
  appName: "ocaptain",
  baseURL: BASE_URL,
  database: drizzleAdapter(db(), {
    provider: "sqlite",
    schema: {
      user: s.user,
      session: s.session,
      account: s.account,
      verification: s.verification,
      jwks: s.jwks,
      oauthClient: s.oauthClient,
      oauthResource: s.oauthResource,
      oauthClientResource: s.oauthClientResource,
      oauthRefreshToken: s.oauthRefreshToken,
      oauthAccessToken: s.oauthAccessToken,
      oauthConsent: s.oauthConsent,
      oauthClientAssertion: s.oauthClientAssertion,
      rateLimit: s.rateLimit,
    },
  }),
  trustedOrigins: [BASE_URL],
  emailAndPassword: {
    enabled: true,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    autoSignIn: true,
    resetPasswordTokenExpiresIn: 60 * 60,
    // A reset signs out every other device: whoever knew the old password is out.
    revokeSessionsOnPasswordReset: true,
    async sendResetPassword({ user, url }) {
      await sendEmail({
        to: user.email,
        subject: "Reset your ocaptain password",
        text: `Hi ${user.name},

Someone (hopefully you) asked to reset your ocaptain password. This link works for one hour:

${url}

If it wasn't you, ignore this email; your password stays the same.`,
      });
    },
  },
  /**
   * For /api/auth/* (OAuth token, registration, consent…). Kept in the
   * database so limits hold across serverless instances. Server actions call
   * auth.api directly, which skips this; they use src/core/rate-limit.ts.
   */
  /**
   * Account endpoints the app only reaches through server actions (auth.api skips this list), so
   * scripts can't post to them directly and get around src/core/rate-limit.ts (per-email limits).
   * /api/auth stays open for OAuth and for the reset link's GET /reset-password/:token.
   */
  disabledPaths: [...CLOSED_AUTH_PATHS],
  rateLimit: {
    enabled: process.env.NODE_ENV === "production",
    storage: "database",
    window: 60,
    max: 100,
  },
  session: {
    expiresIn: 60 * 60 * 24 * 30,
    updateAge: 60 * 60 * 24,
    additionalFields: {
      /** The crew picked for the agent being connected (/connect/crew). */
      agentCrewId: { type: "string", required: false, input: false },
    },
  },
  advanced: {
    database: { generateId: () => crypto.randomUUID() },
    // Per checkout in development, so two worktrees' dev servers don't sign each other out (cookie-names.ts).
    ...(COOKIES.authPrefix ? { cookiePrefix: COOKIES.authPrefix } : {}),
  },
  plugins: [
    jwt(),
    mcp({
      resource: MCP_RESOURCE,
      loginPage: "/sign-in",
      consentPage: "/connect",
      scopes: [...OAUTH_SCOPES],
      // Agents always act for an organizer: no client_credentials (machine-only) tokens.
      grantTypes: ["authorization_code", "refresh_token"],
      // MCP clients (Claude, Claude Code, Inspector) register themselves.
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationDefaultApplicationType: "infer",
      postLogin: {
        page: "/connect/crew",
        async shouldRedirect({ user, session, isContinuation }) {
          const crews = await listMemberships(db(), user.id);
          const only = crews.length === 1 ? crews[0] : undefined;
          if (only) {
            await rememberAgentCrew(session.id, only.crewId);
            return false;
          }
          // Always ask when there's a choice; on return, accept only a crew they belong to.
          if (!isContinuation) {
            await rememberAgentCrew(session.id, null);
            return true;
          }
          return !crews.some((c) => c.crewId === session.agentCrewId);
        },
        consentReferenceId({ session }) {
          const crewId = session.agentCrewId;
          if (typeof crewId !== "string" || !crewId) throw new Error("Pick a crew before connecting an agent.");
          return crewId;
        },
      },
      customAccessTokenClaims: ({ referenceId }) => (referenceId ? { crew_id: referenceId } : {}),
    }),
    // Must stay last: lets server actions set the session cookie.
    nextCookies(),
  ],
});
