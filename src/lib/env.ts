/**
 * Environment checks (M5). Run once at server start (src/instrumentation.ts):
 * in production a missing or weak setting stops the server with a list of
 * what to fix, instead of failing later on the first request that needs it.
 * Pure, so it's unit-tested.
 */

export interface EnvReport {
  errors: string[];
  warnings: string[];
}

const SECRETS = ["BETTER_AUTH_SECRET", "CONFIRM_SECRET", "PLAYER_LINK_SECRET"] as const;
const MIN_SECRET = 32;

const isLocalHost = (host: string) =>
  host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");

export function checkEnv(env: Record<string, string | undefined>, production: boolean): EnvReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const need = (msg: string) => (production ? errors : warnings).push(msg);

  for (const k of SECRETS) {
    const v = env[k];
    if (!v) need(`${k} is not set (32+ random characters; see .env.example).`);
    else if (v.length < MIN_SECRET) need(`${k} is shorter than ${MIN_SECRET} characters.`);
  }
  const values = SECRETS.map((k) => env[k]).filter((v): v is string => !!v);
  if (new Set(values).size !== values.length)
    need("BETTER_AUTH_SECRET, CONFIRM_SECRET and PLAYER_LINK_SECRET must all be different.");

  const base = env.BETTER_AUTH_URL;
  if (!base) need("BETTER_AUTH_URL is not set (the app's public origin, e.g. https://ocaptain.example.com).");
  else {
    let url: URL | null = null;
    try {
      url = new URL(base);
    } catch {
      errors.push(`BETTER_AUTH_URL is not a URL: ${base}`);
    }
    if (url) {
      if (url.pathname !== "/" || url.search || url.hash)
        errors.push("BETTER_AUTH_URL must be an origin only, with no path (e.g. https://ocaptain.example.com).");
      if (production && url.protocol !== "https:" && !isLocalHost(url.hostname))
        errors.push("BETTER_AUTH_URL must use https in production.");
    }
  }

  const db = env.DATABASE_URL;
  if (!db) need("DATABASE_URL is not set.");
  else if (/^(libsql|https?|wss?):/.test(db) && !env.DATABASE_AUTH_TOKEN && !db.includes("authToken="))
    warnings.push("DATABASE_URL is remote but DATABASE_AUTH_TOKEN is empty. Turso needs a token.");
  else if (production && db.startsWith("file:"))
    warnings.push("DATABASE_URL is a local file. Fine on a single server with a disk; not on serverless hosts.");

  const email = [env.RESEND_API_KEY, env.EMAIL_FROM].filter(Boolean).length;
  if (email === 1) errors.push("Set both RESEND_API_KEY and EMAIL_FROM, or neither.");
  else if (email === 0 && production)
    warnings.push("No email sender (RESEND_API_KEY, EMAIL_FROM): password reset emails can't be sent.");

  if (production && !env.CRON_SECRET)
    warnings.push("CRON_SECRET is not set: daily housekeeping (/api/maintenance) is off.");
  else if (env.CRON_SECRET && env.CRON_SECRET.length < 16) errors.push("CRON_SECRET is shorter than 16 characters.");

  // Web push (ADR 0015): optional, both keys or neither, and the scheduled run needs CRON_SECRET.
  const vapid = [env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY].filter(Boolean).length;
  if (vapid === 1) errors.push("Set both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (npm run push:keys), or neither.");
  else if (vapid === 2) {
    const pub = Buffer.from(env.VAPID_PUBLIC_KEY ?? "", "base64url");
    const priv = Buffer.from(env.VAPID_PRIVATE_KEY ?? "", "base64url");
    if (pub.length !== 65 || pub[0] !== 4 || priv.length !== 32)
      errors.push("VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY isn't a P-256 key from npm run push:keys.");
    if (production && !env.CRON_SECRET)
      warnings.push("VAPID keys are set but CRON_SECRET isn't: game reminders and retries (/api/push) won't run.");
  } else if (production) warnings.push("No VAPID keys: push notifications to players are off (npm run push:keys).");

  return { errors, warnings };
}
