# 01: Monorepo foundation: shared contracts, API and web skeletons

**What to build:** A bun workspace in `src/` with three packages that install, test, typecheck and lint green, so every later ticket only adds behaviour. `@alerts/contracts` holds the complete shared contract: every format constant, the Zod schemas (create body, alert, price tick, list response, every stream event, error bodies), exact decimal helpers, the retention rule and event-id helpers, with derived types only. `@alerts/api` boots on `127.0.0.1` from validated config, with the error filter, the dependency object for tests (`build-app.ts` with clock, ids, random, scheduler; empty module list that 02 extends with `AlertsModule` only and 03 with `PricesModule` only), the body parser off, shutdown hooks, and a proof that a streamed response works under Bun. `@alerts/web` serves an empty `/alerts` page inside `<div id="root">`. The alerts launch recipe exists.

**Spec refs:** FR-001, FR-005, FR-007, FR-008, FR-010, FR-011, FR-013, FR-023, FR-029, FR-031, D4, D5, D7, D8, D16, D21, D22, D24, R1, R2, R3, R4, R5, R6, R9, R12, R13, data-model.md#Formats, contracts/http-api.md

**Blocked by:** None

**Status:** ready-for-agent

- [ ] `src/package.json` (bun workspaces `apps/*`, `packages/*`), `src/bun.lock`, `src/tsconfig.base.json`; each package has `test`, `typecheck` (`tsc -b`), `lint` (`oxlint --type-aware --deny-warnings`); `.gitignore` adds `.next/`, `*.tsbuildinfo`, `next-env.d.ts`; `.ai/bin/task verify` runs all three units.
- [ ] Contracts schema tests: accept/reject table for every format in `data-model.md#Formats` with boundaries (level `"0"`, `"01"`, `"1e5"`, number, 13 integer digits, 9 decimals, `"0.00000001"`, `"999999999999.99999999"`; note trimmed, whitespace-only → `null`, 140 vs 141 chars, control char → error; unknown fields stripped; times with/without ms; UUID v4 vs v1).
- [ ] Decimal tests: `parseScaled`/`formatScaled`/`compareScaled`; `"100000.50"` → `"100000.5"`, `"100000.00"` → `"100000"`; no `number` used for values.
- [ ] `retain` tests: 100 newest inactive kept by (`createdAt`, `id`) desc, ties by `id`, active never evicted, input order irrelevant.
- [ ] Event id tests: format/parse `<epoch>-<seq>`, regex boundaries (`-0`, leading zero, 17 digits, upper-case epoch → invalid).
- [ ] Stream event schemas cover `alert.created|cancelled|triggered` (full alert), `price`, `resync`; validation error body shape `{code, detail, issues[{path, message}]}`.
- [ ] `loadConfig(env)`: `ALERTS_PRICE_MODE` default `random`, `manual` accepted, `Manual`/`""`/`test` → error naming the variable; `ALERTS_API_PORT` default 4000, invalid → error naming it; the API listens on `127.0.0.1` only (test asserts the bound address).
- [ ] Global error filter: `ApiError` → `{code, detail, ...}`; unknown error → `500 {"code":"internal","detail":"Internal error"}` without stack.
- [ ] Bun streaming smoke test: a test-only route writes chunks over time and the client reads them incrementally via `fetch`; `writableLength` or the fallback byte counter (R4) is chosen and documented in the code.
- [ ] Web: `next build` succeeds; `/alerts` renders inside `<div id="root">`; Vitest + jsdom configured with one passing component test.
- [ ] `.ai/serve.d/alerts.env` as in plan → "Launch"; `bun run start`/`bun src/main.ts` start both apps locally.
- [ ] `.ai/bin/task verify` → `VERIFY: PASS`.
