# Research: Price Alerts

Technical direction from the user: monorepo for the task in `src/`, **bun instead of npm**; several serve recipes so T-003's e2e keeps running (see plan → "Workflow prerequisite W1").

Each item: Decision / Rationale / Alternatives.

## R1. Workspace layout and package manager

- **Decision**: bun workspaces rooted at `src/package.json` (`"workspaces": ["apps/*", "packages/*"]`), one lockfile `src/bun.lock`. Packages `@alerts/api` (`src/apps/api`), `@alerts/web` (`src/apps/web`), `@alerts/contracts` (`src/packages/contracts`), linked with `"@alerts/contracts": "workspace:*"`. Shared `src/tsconfig.base.json` (strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `moduleResolution: bundler`, `verbatimModuleSyntax`). Each package has scripts `test`, `typecheck` (`tsc -b`), `lint` (`oxlint --type-aware --deny-warnings`) and its own `.oxlintrc.json` (same rules as `frontend/`, plus `nestjs`-friendly allowances in api only if needed). `.gitignore` gets `.next/` and `*.tsbuildinfo`.
- **Rationale**: the user asked for bun; `.ai/bin/codeunits.py` detects `bun.lock` above a unit and runs the scripts with bun. One lockfile keeps the three packages on one dependency graph.
- **Alternatives**: npm workspaces in the repo root (the task's layout) — the user chose `src/` and bun; pnpm — not asked for.

## R2. Shared schemas: Zod 4, consumed as TypeScript source

- **Decision**: `@alerts/contracts` uses Zod 4 and exports TypeScript source directly (`"exports": {".": "./src/index.ts"}`), no build step. Types come from `z.infer` / `z.input` only. Web sets `transpilePackages: ['@alerts/contracts']`; Bun runs the `.ts` directly; `tsc -b` follows the `.ts` exports with `moduleResolution: bundler`.
- **Rationale**: one schema validates the API body and the form (FR-010); a "just-in-time" internal package needs no `dist/` to be built before tests or typecheck of a consumer (verify runs units independently).
- **Alternatives**: Valibot (smaller, but issues/paths API less familiar to Nest pipes); a built `dist/` (verify order dependency between units); class-validator DTOs (duplicate the schema, FR-010 forbids).

## R3. Exact decimals

- **Decision**: contracts module `decimal`: `parseScaled(s) -> bigint` (×10⁸, input already regex-validated), `formatScaled(b) -> string` canonical (no trailing zeros, no trailing dot), `compareScaled`. The level regex and the price regex are one constant. The random walk (api) multiplies `priceScaled × (10_000_000 + u) / 10_000_000`, `u` integer in [−5000, 5000], then rounds to 0.01 (10⁶ in scaled units) half-to-even with bigint arithmetic. JSON carries strings only.
- **Rationale**: constitution I; FR-008; D5, D20. 12 integer digits + 8 fractional fit easily in bigint.
- **Alternatives**: decimal.js / big.js — a dependency for three operations.

## R4. API runtime: NestJS 12 on Bun

- **Decision**: `src/apps/api` runs with `bun src/main.ts` (no build). Bun's transpiler supports legacy decorators and `emitDecoratorMetadata` (from `tsconfig`: `experimentalDecorators`, `emitDecoratorMetadata`), so Nest DI by type works. `@nestjs/platform-express`. Listens on `127.0.0.1` only, port from `ALERTS_API_PORT` (default `4000`). `app.enableShutdownHooks()` so `onApplicationShutdown` stops the ticker and closes streams (FR-034).
- **Rationale**: bun was requested; no compile step for decorators; one transpiler for runtime and tests (R5).
- **Alternatives**: Node 24 + SWC (`@swc-node/register` or Nest CLI `--builder swc`) — second toolchain; Node type stripping — cannot run decorators.
- **Risk to verify in ticket 01**: Bun's `node:http` compatibility for long-lived streamed responses (`res.write`, `'drain'`, `'close'`, `writableLength`). If `writableLength` is not reliable on Bun, the stream keeps its own counter of bytes written since the last `'drain'` (FR-034 1 MiB rule). Ticket 01 has a smoke test for a streamed response under Bun.

## R5. API tests: `bun test`

- **Decision**: `bun test` for api and contracts. Unit tests on pure modules; HTTP tests start the Nest app on port 0 (`app.listen(0, '127.0.0.1')`) with injected fakes (clock, ids, random, scheduler) and call it with `fetch`, including the SSE stream read through `response.body.getReader()`.
- **Rationale**: same transpiler as runtime (decorator metadata); real sockets are needed for SSE anyway; no supertest.
- **Alternatives**: Vitest + `unplugin-swc` — another transpiler for decorators; supertest — buffers responses, poor for SSE.

## R6. Check order and body handling in NestJS

- **Decision**: Nest's built-in body parser is disabled (`bodyParser: false`). `POST /alerts` is a thin controller that calls one application service `createAlert(request, deps)` where `request = {userId, idempotencyKey, readBody}`; the steps run in D13 order: auth guard (401) → rate-limit guard (429) → key format (400) → `readBody(4096)` (413 if more than 4096 bytes; malformed JSON → 422 with issue path `""`) → Zod parse (422) → idempotency lookup → domain → store outcome. Guards are the auth stub (FR-004: the only reader of `X-User-Id`) and the token bucket. Errors are thrown as one `ApiError(status, code, detail, extra?)` mapped by a global exception filter to `{code, detail, ...}`; any unexpected error → `500 {"code":"internal","detail":"Internal error"}` without stack (T16). 413 body: `{"code":"payload_too_large","detail"}`.
- **Rationale**: Express body parsing runs before guards, which would put 413/422 before 401/429 (violates FR-019). Reading the body inside the pipeline keeps the order in one testable function.
- **Alternatives**: middleware order tricks — still before guards; `rawBody: true` — body is still read before guards.

## R7. SSE on the server

- **Decision**: `GET /alerts/stream` uses `@Res()` and writes frames by hand through a `StreamHub` service: guards first (401, then the 5-stream check → 429 `too_many_streams` before any header is sent), then `200` with `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`, flushes headers, writes the replay or `resync`, registers the connection. Frames: `id: …\nevent: …\ndata: <json>\n\n`; heartbeat `: hb\n\n` every 10 s; one 500 ms price timer per hub (not per connection) iterates connections and sends changed prices. `req.on('close')` unregisters. Rate limit does not apply to `GET`.
- **Rationale**: `@Sse()` returns an Observable: no control of the status before headers, of per-connection buffer size, or of the exact frame layout for `resync` without data.
- **Alternatives**: `@Sse()` + RxJS — see above.

## R8. Alert engine data structure

- **Decision**: own array-backed binary heap `Heap<T>(compare)` in api; per symbol `up: min-heap by (level, createdAt, id)` and `down: max-heap by level (ties createdAt, id)`. Cancel sets a flag on the alert record; flagged entries are dropped when they reach the top. `processTick(symbol, priceScaled)` pops while the top crosses, collects triggered alerts, sorts the k triggered by (`createdAt`, `id`) (FR-026), returns them. The heap takes an optional `onCompare` counter for the complexity test (SC-002).
- **Rationale**: D18, ADR-0004, no dependency.
- **Alternatives**: sorted array (O(n) insert), red-black tree (more code, no gain).

## R9. Next.js 16 web app

- **Decision**: App Router. `app/layout.tsx` wraps children in `<div id="root">` (the e2e smoke test checks `#root`). `app/alerts/page.tsx` — Server Component, `dynamic = 'force-dynamic'`; reads cookie `uid` via `cookies()`; Server Action `signIn(formData)` validates and sets the cookie; invalid cookie → the page renders the sign-in form (it validates the cookie itself), and `proxy.ts` (Next 16's request proxy, matcher `/alerts` and `/api/alerts/:path*`) deletes an invalid `uid` cookie on the response, because Server Components cannot modify cookies. Relay routes treat a missing or invalid cookie as no identity: they forward without `X-User-Id`, and the alerts API answers 401 (one place decides). Route Handlers (`runtime = 'nodejs'`): `app/api/alerts/route.ts` (GET, POST), `app/api/alerts/[id]/route.ts` (DELETE), `app/api/alerts/stream/route.ts` (GET). Each is built from one factory `createRelay({fetch, baseUrl, timeoutMs, clock})` so it can be tested without Next. Stream relay: `fetch(upstream, {signal})` with a 5 s header timeout, then `new Response(upstream.body, {headers})`; the browser's `request.signal` aborts the upstream fetch. Run in serve with `next build && next start` (no dev overlay or HMR noise in e2e).
- **Rationale**: FR-001, FR-035, FR-036; testable relay seam.
- **Alternatives**: Next `rewrites` to the API — cannot drop/set `X-User-Id`, map timeouts, or hide `/__test/*` reliably; `proxy.ts` (middleware) — same limits and not meant for streaming bodies.

## R10. Web tests

- **Decision**: Vitest + jsdom + Testing Library (as `frontend/`). Pure modules first (parser, reducer, backoff, SSE frame decoder, toast queue, formatters, idempotency-key policy). Hooks are tested with injected transport, scheduler and random; components with a fake hook state. Route handlers are tested through the relay factory with a fake `fetch`. Server Components are not unit-tested; they are covered by e2e.
- **Rationale**: constitution II; CODING_STANDARDS (hook tested without rendering the list).

## R11. Client SSE reader

- **Decision**: own `openStream({url, lastEventId, fetch, signal})` that reads `response.body` with a `TextDecoder` and a pure incremental frame decoder `decodeSse(buffer) -> {frames, rest}` (lines `id:`, `event:`, `data:`, comments, blank-line terminator; CRLF tolerated). The connection controller is a pure reducer + command runner (as `leaderboard/sync.ts` in T-003): state `connecting | live | reconnecting`, `attempt`, `lastApplied`, `pendingResync`; commands `fetchSnapshot`, `openStream`, `schedule(delay)`, `cancelTimers`. Backoff `min(10000, 500 × 2^attempt) × (0.8 + 0.4 × random())`; reset only after 5 s open; 30 s watchdog on no bytes.
- **Rationale**: FR-039, ADR-0003; pure parts test without timers.
- **Alternatives**: native `EventSource` — rejected in decisions; `@microsoft/fetch-event-source` — dependency with its own retry policy.

## R12. Rate limiter and clock

- **Decision**: token bucket per user in api, capacity 10, 5 tokens/s, tokens stored as integer milli-tokens with an injected `now()` in ms; `Retry-After` = ceil(seconds until one token) (≥ 1). Clock interface `{ now(): number }` (ms); ISO times via `new Date(ms).toISOString()` (always `.sssZ`, matches FR-007).
- **Rationale**: FR-018; integers avoid float drift (tokens are not money, but exact refill makes the 200 ms test exact).

## R13. Ids and randomness

- **Decision**: alert ids from an injected `() => string` (default `crypto.randomUUID()`, v4). Epoch: 8 characters `[0-9a-z]` from an injected random source at startup. Random walk: seeded PRNG (mulberry32) with an injected seed (default from `crypto.getRandomValues`). Idempotency key in the form: 16 bytes from `crypto.getRandomValues` → 32 lowercase hex.
- **Rationale**: FR-031, FR-027, FR-044; determinism in tests.

## R14. Logging

- **Decision**: Nest `Logger` in api: dropped ticks (`warn`, with reason), stream open/close (`debug`), unexpected errors (`error`). Writes (create, cancel, trigger) logged at `log` level with user, alert id and key (T14). Web: `console.warn` for ignored/invalid stream messages through an injected logger.

## R15. e2e in the alerts recipe

- **Decision**: alerts recipe runs the API with `ALERTS_PRICE_MODE=manual` (deterministic); tests inject ticks with `POST {API_URL}/__test/ticks` and the current time (strictly increasing per symbol: helper keeps the last `ts`). Random mode is checked by restarting the backend with `appEnv: 'ALERTS_PRICE_MODE=random'`. Stream outages that keep server state (replay) are provoked with Playwright `page.route('**/api/alerts/stream', r => r.abort())` and `unroute`; restarts (resync) with `backend.restart()`. Tests live in `e2e/tests/alerts/`.
- **Rationale**: real triggers must be deterministic (decisions: "Random walk in e2e: flaky"); blocking the stream route provokes replay without a test-only server endpoint.
