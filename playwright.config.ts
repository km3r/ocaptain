/**
 * End-to-end tests (e2e/): the real app in a browser, against a fresh demo
 * crew. `npm run e2e` builds and starts its own server (scripts/e2e-server.mts)
 * on this checkout's own port (e2e/port.ts), so runs in several worktrees
 * don't test each other's server. One worker: the tests share that database.
 */
import { defineConfig, devices } from "@playwright/test";
import { e2ePort } from "./e2e/port";

const PORT = e2ePort(process.cwd());

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "phone",
      use: {
        ...devices["Pixel 7"],
        // CI uses the Google Chrome GitHub's Ubuntu runners already have: installing Playwright's
        // Chromium there means apt packages, which once took 13 minutes on a slow mirror.
        ...(process.env.CI ? { channel: "chrome" } : {}),
      },
    },
    // iPhone Safari, where most players open their links. Opt-in (E2E_WEBKIT=1; CI runs it in a job of its own):
    // WebKit needs its own download and system packages. Only the read-only specs, which can run after the
    // Chromium ones against the same database.
    ...(process.env.E2E_WEBKIT
      ? [{ name: "iphone", use: { ...devices["iPhone 13"] }, testMatch: /(smoke|a11y)\.spec\.ts$/ }]
      : []),
  ],
  webServer: {
    command: "npm run e2e:serve",
    url: `http://localhost:${PORT}/api/health`,
    timeout: 300_000,
    reuseExistingServer: false,
    stdout: "pipe",
    // The server listens where the tests look, whatever folder it starts in.
    env: { E2E_PORT: String(PORT) },
  },
});
