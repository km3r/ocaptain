/**
 * Organizer auth (ADR 0006): Better Auth, email + password, sessions in our
 * libSQL database. Players never sign in; they use player links (M4).
 * M1.5 adds @better-auth/mcp here for agent OAuth.
 */
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { db } from "@/db/client";
import { account, session, user, verification } from "@/db/schema";

import { MIN_PASSWORD_LENGTH } from "./auth-config";

export const auth = betterAuth({
  appName: "ocaptain",
  database: drizzleAdapter(db(), { provider: "sqlite", schema: { user, session, account, verification } }),
  emailAndPassword: { enabled: true, minPasswordLength: MIN_PASSWORD_LENGTH, autoSignIn: true },
  session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
  advanced: { database: { generateId: () => crypto.randomUUID() } },
  // Must stay last: lets server actions set the session cookie.
  plugins: [nextCookies()],
});
