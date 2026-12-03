/** Runs once per server start (Next.js instrumentation): check the environment before serving. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // `next build` may run this without production secrets (CI); the running server is what must be configured.
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { checkEnv } = await import("./lib/env");
  const production = process.env.NODE_ENV === "production";
  const { errors, warnings } = checkEnv(process.env, production);
  for (const w of warnings) console.warn(`[ocaptain] ${w}`);
  if (errors.length) {
    const list = errors.map((e) => `  - ${e}`).join("\n");
    if (production) throw new Error(`ocaptain can't start. Fix the environment:\n${list}`);
    for (const e of errors) console.error(`[ocaptain] ${e}`);
  }
}
