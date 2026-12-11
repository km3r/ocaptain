import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    // `npm run test:coverage` (CI runs it). The floors guard the layers unit tests own: rules and commands.
    // The app and lib layers are covered by e2e/, so they're reported but have no floor here.
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["**/*.test.ts", "src/core/commands/testing.ts"],
      reporter: ["text-summary", "json-summary", "html"],
      thresholds: {
        "src/domain/**": { lines: 98, branches: 92, functions: 98 },
        "src/core/**": { lines: 96, branches: 84, functions: 96 },
      },
    },
  },
});
