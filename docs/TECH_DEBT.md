# Tech debt & accepted risks

Keep this current. Each item: what, why accepted, when to revisit.

| Item                                                                       | Why it's OK for now                                                                                                                               | Revisit                            |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `npm audit`: 4 moderate (esbuild ≤0.24 via `drizzle-kit` → `@esbuild-kit`) | Dev-only. The advisory concerns esbuild's dev **server**, which drizzle-kit doesn't run. `audit fix --force` would downgrade drizzle-kit to 0.18. | Each drizzle-kit release           |
| No auth yet; `crew_members.user_id` has no FK                              | Auth (Better Auth) lands with M1 screens. Its tables will be added then and the FK wired.                                                         | M1                                 |
| Coverage counts first-choice positions only, and "flex" may double count   | An intentional, explainable heuristic (DESIGN §5). Optimal matching would be opaque to organizers.                                                | After real use                     |
| Re-split after finalise: policy for overpaid people undefined              | No UI yet (ADR 0003).                                                                                                                             | M3                                 |
| `AGENTS.md` is generated and re-added by `next dev`                        | It's committed so the tree stays clean. CLAUDE.md imports it.                                                                                     | Next.js upgrades                   |
| Scaffold pinned `@types/node@^20`, bumped to ^24 to match runtime/engines  | Done, noted for upgrades.                                                                                                                         | Node upgrades                      |
| Vitest config is `.mts` because the package isn't `"type": "module"`       | Avoids an ESM/CJS warning without changing how Next loads configs.                                                                                | If we switch to `"type": "module"` |
