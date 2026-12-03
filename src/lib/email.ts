/**
 * Outgoing email for account mail only (password reset). ocaptain never
 * emails players or sends chat messages (DESIGN §8).
 *
 * Sends through Resend's HTTP API when RESEND_API_KEY and EMAIL_FROM are set.
 * Without them, development prints the message to the server log; production
 * logs that it couldn't send (src/lib/env.ts warns at start).
 */
import "server-only";

export interface Email {
  to: string;
  subject: string;
  text: string;
}

export async function sendEmail(m: Email): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) {
    if (process.env.NODE_ENV === "production") console.error(`[email] No sender configured; "${m.subject}" not sent.`);
    else console.info(`[email] (dev, not sent) To: ${m.to}\nSubject: ${m.subject}\n\n${m.text}`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text }),
  });
  if (!res.ok) throw new Error(`Email send failed: ${res.status} ${await res.text().catch(() => "")}`);
}
