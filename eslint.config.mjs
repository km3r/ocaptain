import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * Account-level writes go through src/core/account-commands.ts (executeAccount): input checked, a limit per
 * account, one error shape, authorization in the command (architecture review 2026-12-12 #2). Pages, actions
 * and server glue may read with these modules, but not call their writes directly.
 */
const ACCOUNT_WRITES = "Account writes go through executeAccount() and a command in src/core/account-commands.ts.";
const accountWrites = [
  {
    name: "@/core/account",
    importNames: ["createCrew", "acceptInvite", "claimPlayerLink", "claimFromSharedLink", "unlinkMyAccount"],
    message: ACCOUNT_WRITES,
  },
  {
    name: "@/core/community",
    importNames: [
      "updateProfile",
      "applyProfileTo",
      "hideAccount",
      "hideInviter",
      "unhideAccount",
      "answerPlayerInvite",
      "setAccountCalendarFeed",
    ],
    message: ACCOUNT_WRITES,
  },
  {
    name: "@/core/push",
    importNames: ["saveAccountPushSubscription", "removeAccountPushSubscription", "setCaptainPushKinds"],
    message: ACCOUNT_WRITES,
  },
  { name: "@/core/sample", importNames: ["startSample", "deleteSample"], message: ACCOUNT_WRITES },
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/app/**/*.{ts,tsx}", "src/lib/**/*.{ts,tsx}"],
    ignores: ["**/*.test.ts"],
    rules: { "no-restricted-imports": ["error", { paths: accountWrites }] },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    // End-to-end build and reports (playwright.config.ts).
    ".next-e2e/**",
    "test-results/**",
    "playwright-report/**",
    // Unit test coverage report (npm run test:coverage).
    "coverage/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
