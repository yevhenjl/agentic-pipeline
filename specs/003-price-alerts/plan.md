# Implementation Plan: Price Alerts

**Branch**: `T-004-price-alerts` | **Date**: 2026-12-03 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/003-price-alerts/spec.md`; decisions `.ai/tasks/T-004.decisions.md`; ADR-0003, ADR-0004, ADR-0005; [threat-model.md](./threat-model.md). Technical direction: monorepo in `src/`, bun instead of npm.

## Summary

A bun-workspace monorepo in `src/` with three packages. `@alerts/contracts`: Zod schemas, exact decimal helpers, the retention rule and format constants shared by both apps. `@alerts/api` (NestJS 12 on Bun, loopback only): per-user alert book with idempotent rate-limited create/cancel, a two-heap trigger index per symbol, a price service mock (random walk or manual ticks), and an SSE stream with an epoch-scoped per-user event journal (replay or `resync`). `@alerts/web` (Next.js 16): the only public origin; cookie sign-in, relay Route Handlers to the API, a server-rendered `/alerts` page that then syncs through its own fetch-based SSE reader with capped backoff, shows toasts, a connection indicator and the current price. `backend/` and `frontend/` are untouched.

## Technical Context

**Language/Version**: TypeScript 7 (strict) everywhere; Bun 1.4 (package manager, API runtime, api/contracts tests); Node 24 (Next.js runtime, Vitest).

**Primary Dependencies**: `zod@4` (contracts); `@nestjs/core|common|platform-express@12`, `reflect-metadata`, `rxjs` (Nest peer) (api); `next@16`, `react@19`, `react-dom@19` (web). Dev: `typescript@~7`, `oxlint`, `oxlint-tsgolint`, `vitest`, `jsdom`, `@testing-library/react|user-event|jest-dom`, `@types/bun`. Nothing else (R1–R13).

**Storage**: in-memory maps per user and per symbol; nothing persisted.

**Testing**: `bun test` for contracts and api (pure units; HTTP/SSE through a real listening app on port 0 with fakes); Vitest + jsdom + Testing Library for web (pure modules, hooks with injected transport/scheduler/random, relay factory with fake `fetch`); Playwright e2e on the running apps (`e2e/tests/alerts/`).

**Target Platform**: one API process + one Next.js server on macOS/Linux, both on `127.0.0.1`; modern browsers.

**Project Type**: web application (API + web + shared package).

**Performance Goals**: tick O(log n + k) at 10 000 active alerts per symbol (operation count, SC-002); ≤ 2 `price` events/s per symbol per connection; trigger → toast ≤ 1 s locally (SC-005).

**Constraints**: no `number` arithmetic on prices/levels; all time, timers, randomness, ids and epoch injected; bounded per-user memory (SC-008); check order FR-019 / FR-020.

**Scale/Scope**: 3 symbols, 4 API endpoints + 1 test endpoint, 3 relay routes, 1 page.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | How the plan complies | Status |
|---|---|---|
| I. Correct Money | Prices and levels are strings on the wire and bigint ×10⁸ inside (R3); random walk in bigint with ROUND_HALF_EVEN to 0.01 (the only rounding point, D20); display uses server strings unchanged. | ✅ |
| II. Test-First on Agreed Seams | Seams listed below; pure modules take clock/random/ids as arguments; every ticket lists its seams and writes failing tests first. | ✅ |
| III. Simplicity | In-memory; own heap, own SSE reader; one schema library; scaling only in "Scaling notes". | ✅ |
| IV. Real-Time Discipline | Snapshot (`GET /alerts` with `lastEventId`) + ordered per-user events with `seq`; gap → `resync` → snapshot refetch; server throttles prices to 500 ms; client buffers prices (250 ms flush); capped exponential backoff with jitter. **Deviation**: reconnect replays from `Last-Event-ID` instead of always refetching the snapshot (ADR-0003); alert events are applied without a buffer → Complexity Tracking. | ⚠️ justified |
| V. Security Baseline | Identity from the cookie → relay → one guard (ADR-0005), never from the body; Zod at every boundary (body, ticks, stream messages, snapshot); mandatory `Idempotency-Key` (ADR-0002); per-user token bucket on POST/DELETE; T3 OWASP review in `threat-model.md`. | ✅ |

**Post-design re-check (after Phase 1)**: still ✅ with the IV deviation justified. R6 disables Nest's body parser so 413/422 come after 401/429 (FR-019).

## Test seams

Agreed seams (constitution II). Tests target only these; each gets failing tests first.

Contracts (`@alerts/contracts`):

1. `decimal`: `parseScaled`, `formatScaled` (canonical), `compareScaled`; boundaries `"0.00000001"`, `"999999999999.99999999"`, `"100000.00"` → `"100000"`.
2. Schemas: `CreateAlertBody`, `Alert`, `PriceTick`, `AlertListResponse`, `StreamEvent` (per event), `ErrorBody` — accept/reject tables for every regex and boundary of `data-model.md#Formats`; `note` trim/control chars/140; unknown fields stripped; number `level` rejected.
3. `retain(alerts)` — 100 inactive newest kept, ties by `id`, active never evicted.
4. `eventId`: `formatEventId(epoch, seq)`, `parseEventId(s) -> {epoch, seq} | null`.

API (`@alerts/api`):

5. `TokenBucket.take(now)` — capacity 10, refill 5/s, `retryAfterSeconds`.
6. `IdempotencyStore.lookup(key, fingerprint)` / `.store(...)` — replay, conflict, 100-key eviction.
7. `AlertBook` (per user, pure, clock and ids injected): `create(body, lastPrice)` → alert | `alert_limit_reached` | `level_already_crossed`; `cancel(id)` → per FR-020; `trigger(id, tick)`; `snapshot()`; retention.
8. `Journal`: `append(event) -> id`, `since(lastEventId) -> {replay: events} | {resync: true}` — every row of `contracts/sse-stream.md` start table.
9. `Heap` and `TriggerIndex.add/cancel/processTick(priceScaled) -> Alert[]` — touch, jump over many, lazy cancel, ordering (FR-026), comparison count at n = 10 000 (SC-002).
10. `PriceWalk(start, rng).step()` — bounds, rounding half-even at x.xx5, determinism by seed; `validateTick(tick, last)` — every D21 drop reason.
11. `loadConfig(env)` — `ALERTS_PRICE_MODE` exactly `random`/`manual`, error names the variable; port default 4000.
12. `createAlert(request, deps)` — the full FR-019 order with fakes (every status code, every stored/non-stored outcome).
13. HTTP/SSE via a listening app (`buildApp(deps)` + `fetch`): auth guard on every route, 413 vs 401 order, DELETE order, stream replay/resync/429/heartbeat/price throttle/1 MiB close, `/__test/ticks` only in manual mode, shutdown closes streams.

Web (`@alerts/web`):

14. `createRelay({fetch, baseUrl, timeoutMs})` → handlers: header stripping/setting, forwarding, 502/504, stream passthrough and abort.
15. `identity`: `readUid(cookieValue) -> UserId | null`; sign-in action validation.
16. `decodeSse(buffer)` — frames, comments, CRLF, partial chunks.
17. `parseStreamEvent(frame)` / `parseSnapshot(json)` — never throw; every D33 rule.
18. `alertsReducer(state, event)` — create/cancel/trigger by id, dedupe, `seq`/epoch rules, resync replace, retention, toast generation (live, replay, after resync).
19. `syncMachine(state, input, random) -> {state, commands}` — connecting/live/reconnecting, backoff formula and reset after 5 s, watchdog 30 s, snapshot timeout/retry, SSR-failure start.
20. `toastQueue` — 8 s expiry with injected clock, 3 visible + "+N more".
21. `idempotencyKeyPolicy` — new key on change / final response, same key after 5xx/timeout/network.
22. `formatTime(iso, now, zone)` — `HH:mm:ss`, date when not today.
23. `useAlertsSync({transport, scheduler, random, clock, logger})` — no `setState` per price (250 ms flush), cleanup on unmount (without rendering the page).
24. `<AlertsPage>` components with a fake hook state — indicator, dimming, form errors mapping, Cancel, empty text, toasts rendered as text.

## Request flow

### `POST /alerts` (api)

1. `AuthGuard` — `X-User-Id` regex → else 401. The only reader of the header (FR-004).
2. `RateLimitGuard` — `bucket(user).take(clock.now())` → else 429 + `Retry-After`.
3. Controller → `createAlert({userId, idempotencyKey, readBody}, deps)`:
   1. key regex → else 400 `idempotency_key_required`;
   2. `readBody(4096)` → 413 / malformed JSON 422;
   3. `CreateAlertBody.safeParse` → 422 with issues;
   4. fingerprint; `idempotency.lookup` → stored response or 409;
   5. `book.create(body, priceBook.last(symbol))` → 400 `alert_limit_reached` / 503 `price_unavailable` / 400 `level_already_crossed` / alert;
   6. on alert: `triggerIndex.add`, `journal.append(alert.created)`, `streams.publish(user, event)`;
   7. store stored outcomes; respond.
   Steps 4–7 run with no `await` between them (single event loop: FR-021, T11).

### `DELETE /alerts/:id`

Guards as above → id regex (422) → `book.cancel(id)` → on change: `triggerIndex.cancel`, journal `alert.cancelled`, publish → 200 / 404 / 409.

### Tick

`PriceSource` (random: `scheduler.every(100 ms)` × 3 symbols via `PriceWalk`; manual: `POST /__test/ticks`) → `validateTick` (drop + log) → `priceBook.apply` → `triggerIndex.processTick` → for each triggered alert in order: `book.trigger`, journal `alert.triggered`, publish. Prices for streams are read by the hub's 500 ms timer from `priceBook`.

### Stream

`AuthGuard` → stream count ≥ 5 → 429 → headers → `journal.since(Last-Event-ID)` → replay frames or `resync` → register; hub timers: price 500 ms, heartbeat 10 s; write path checks unsent bytes > 1 MiB → `res.destroy()`.

## Frontend flow

- `proxy.ts`: on `/alerts` and `/api/alerts/:path*`, an invalid `uid` cookie is deleted on the response.
- `/alerts` (Server Component): valid cookie? no → `<SignInForm>` (Server Action `signIn`). Yes → `fetchSnapshot(uid)` through the same upstream client (5 s timeout) → `<AlertsPage initial={snapshot | null} uid>` (client). `null` → banner + `reconnecting`.
- `<AlertsPage>` uses `useAlertsSync`: a controller runs `syncMachine` commands with the injected transport (`fetchSnapshot` → `GET /api/alerts`, `openStream` → `GET /api/alerts/stream` with `Last-Event-ID`), feeds events to `alertsReducer`, buffers `price` events in a ref and flushes them every 250 ms; alert events update state immediately.
- Form: `CreateAlertBody` on submit; `POST /api/alerts` with the policy key; 201 → reducer `created(alert)` (dedupe by id) and clear; 422 → issues by path; other errors → one line (message map below).
- Cancel: `DELETE /api/alerts/:id` → 200 → reducer `cancelled(alert)`; error → toast with the message.

Message map (error line / cancel toast): `level_already_crossed` → "Level is already crossed at the current price"; `alert_limit_reached` → "You already have 20 active alerts"; `price_unavailable` → "No price for this symbol yet"; `rate_limited` → "Too many requests, try again in N s"; `alert_not_active` → "Alert already triggered"; `alert_not_found` → "Alert not found"; `idempotency_conflict`, `upstream_*`, 5xx, network → "Could not reach the server, try again".

## UI contract (for components and e2e)

- `<main>` heading "Price alerts". Sign-in: form named "Sign in", textbox "Sign in as", button "Sign in".
- Indicator: `role="status"`, `aria-label="Connection"`, text exactly `connecting` | `live` | `reconnecting`.
- Banner: `role="alert"` text "Could not load alerts" (removed once a snapshot is applied).
- Form `aria-label="New alert"`: combobox "Symbol", radio group "Condition" (↑ crossing up / ↓ crossing down), textbox "Level", textbox "Note", button "Create alert"; field errors linked with `aria-describedby`; error line `role="alert"` inside the form.
- "Current price": `<output aria-label="Current price">` with the string or `—`.
- Table `aria-label="Alerts"`; row per alert (`data-alert-id`); columns Symbol, Condition, Level, Note, Status, Created, Triggered price, Triggered at; button "Cancel" only for active rows; table gets `data-stale="true"` and reduced opacity when not `live`; empty → "No alerts yet".
- Notifications: region `aria-label="Notifications"` (`aria-live="polite"`), each toast `role="alert"`, overflow text "+N more".
- Root layout wraps the page in `<div id="root">` (shared smoke test).

## Launch (serve recipe) and workflow prerequisite W1

The task adds a second app to the launch recipe. Per the user's decision (several recipes), before `/task-implement` one `chore(workflow)` commit (outside the tickets, by the main session with the user's approval) teaches the harness named recipes:

- `.ai/serve.env` stays the default recipe (T-003 app). New `.ai/serve.d/<app>.env` files use the same variables.
- `.ai/bin/task serve [--app <name>] [action]` and `SERVE_APP=<name>`; without either, the recipe whose dirs the task branch changes (so `/task-review`'s plain `task serve` starts the alerts app on this branch); PID/log dir `.ai/run/serve/<name>/`. **Done**: commit `chore(workflow): named serve recipes in .ai/serve.d for several apps`; `task e2e` on the default recipe re-run green (T-003, 8 passed).
- `.ai/bin/task e2e`: for the default recipe runs `e2e/tests/*.spec.ts`; for each `serve.d/<name>.env` starts that app and runs `e2e/tests/<name>/*.spec.ts` plus `e2e/tests/smoke.spec.ts`; one summary line `E2E: PASS|FAIL`. `e2e smoke` (used by `land`) runs the smoke test against every recipe whose code roots exist.
- `e2e/support/app.ts`: `backend` controls pass the current recipe (env `SERVE_APP` set by the harness).

The alerts recipe (`.ai/serve.d/alerts.env`) is created by ticket 01 and kept in step by the tickets that change launching:

```bash
BACKEND_DIR=src/apps/api
BACKEND_PORT=4000
BACKEND_CMD='ALERTS_API_PORT="$BACKEND_PORT" bun src/main.ts'
BACKEND_READY_PATH=/alerts          # any HTTP answer (401) = ready
FRONTEND_DIR=src/apps/web
FRONTEND_PORT=3000
FRONTEND_CMD='bun run build && ALERTS_API_URL="http://127.0.0.1:$BACKEND_PORT" bun run start -- -H 127.0.0.1 -p "$FRONTEND_PORT"'
FRONTEND_READY_PATH=/alerts
APP_ENV='ALERTS_PRICE_MODE=manual'
APP_PATH=/alerts
READY_TIMEOUT=180
```

Environment: `ALERTS_API_PORT` (api, default 4000), `ALERTS_PRICE_MODE` (api, `random` default | `manual`), `ALERTS_API_URL` (web, default `http://127.0.0.1:4000`).

## Project Structure

### Documentation (this feature)

```text
specs/003-price-alerts/
├── spec.md
├── threat-model.md
├── plan.md              # this file
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── http-api.md
│   └── sse-stream.md
├── checklists/requirements.md
└── tickets/             # to-tickets output (BREAKDOWN: tickets)
```

### Source Code (repository root)

```text
src/
├── package.json            # private; "workspaces": ["apps/*","packages/*"]; scripts proxy to packages
├── bun.lock
├── tsconfig.base.json
├── packages/contracts/     # @alerts/contracts (exports ./src/index.ts)
│   ├── package.json  tsconfig.json  .oxlintrc.json
│   └── src/  index.ts  formats.ts  decimal.ts  schemas.ts  events.ts  retention.ts  (+ *.test.ts)
├── apps/api/               # @alerts/api
│   ├── package.json  tsconfig.json  .oxlintrc.json  bunfig.toml
│   └── src/
│       ├── main.ts                 # bootstrap: loopback, shutdown hooks, bodyParser off
│       ├── app.module.ts  build-app.ts (deps injection for tests)
│       ├── config.ts
│       ├── common/  clock.ts  ids.ts  api-error.ts  error.filter.ts  auth.guard.ts  rate-limit.guard.ts  token-bucket.ts  read-body.ts
│       ├── alerts/  alert-book.ts  idempotency.ts  create-alert.ts  alerts.controller.ts  alerts.service.ts
│       ├── engine/  heap.ts  trigger-index.ts
│       ├── prices/  price-book.ts  price-walk.ts  validate-tick.ts  price-source.ts  test-ticks.controller.ts
│       ├── stream/  journal.ts  stream-hub.ts  stream.controller.ts  sse-frame.ts
│       └── (tests next to files: *.test.ts; HTTP tests in test/)
└── apps/web/               # @alerts/web
    ├── package.json  tsconfig.json  .oxlintrc.json  next.config.ts  vitest.config.ts
    ├── proxy.ts
    └── app/  layout.tsx  globals.css
        ├── alerts/  page.tsx  sign-in.tsx  actions.ts
        ├── api/alerts/  route.ts  [id]/route.ts  stream/route.ts
    └── src/
        ├── server/  relay.ts  upstream.ts  identity.ts
        └── alerts/  sse-decoder.ts  messages.ts  reducer.ts  sync-machine.ts  toasts.ts  idempotency-key.ts
                     format.ts  transport.ts  use-alerts-sync.ts  AlertsPage.tsx  AlertForm.tsx  AlertList.tsx
                     ConnectionIndicator.tsx  Toasts.tsx  (+ tests)

e2e/tests/alerts/           # Playwright, one test per quickstart scenario (ticket 08)
.ai/serve.d/alerts.env      # launch recipe (ticket 01)
```

**Structure Decision**: the user asked for a monorepo in `src/` with bun; code roots in `.ai/code-units`: `src/apps/api` (node, ui no), `src/apps/web` (node, ui yes), `src/packages/contracts` (node, ui no). `src/package.json`, `src/bun.lock`, `src/tsconfig.base.json` are workspace config, not code. `.gitignore` adds `.next/`, `*.tsbuildinfo`, `next-env.d.ts`.

## Scaling notes

Not built (constitution III).

- **Several API instances and tick source**: one price-ingest service consumes the real feed and publishes ticks to Kafka (topic `price-ticks`, key = symbol, so ticks of a symbol stay ordered). Alerts are sharded by symbol: each shard owns the trigger heaps for its symbols (consumer group partitions = symbols), so every tick is evaluated by exactly one instance. API instances serving REST/SSE are stateless towards the engine.
- **Exactly-once trigger and delivery**: the trigger is a conditional update in PostgreSQL (`UPDATE alerts SET status='triggered', … WHERE id=$1 AND status='active'`), plus an outbox row with the per-user event in the same transaction. One affected row = the only trigger; the outbox relay publishes to Redis Streams / Kafka keyed by user. Delivery to clients is at-least-once with `seq` dedupe on the client (already the client rule), which gives effectively-once display.
- **Storage**: `alerts(id uuid pk, user_id, symbol, condition, level numeric(20,8), note, status, created_at, triggered_at, triggered_price numeric, cancelled_at)`, partial index `(symbol, condition, level) WHERE status='active'` to rebuild heaps on shard start; `alert_events(user_id, seq, epoch, type, payload, PK(user_id, seq))` replaces the in-memory journal (the epoch can then become a constant, as `seq` survives restarts); `idempotency_keys(user_id, key, fingerprint, status, body, created_at)` with TTL cleanup; active-alert limit via `SELECT count(*) … FOR UPDATE` on a per-user row.
- **SSE fan-out**: each API instance subscribes to the user-event stream for the users connected to it (Redis pub/sub channel per user or a shared stream filtered by user); replay reads from `alert_events`. No sticky sessions needed.
- **Push / Telegram instead of SSE**: a notifier consumes `alert.triggered` from the outbox and sends via Web Push or a Telegram bot (user links a chat id); idempotent by alert id; SSE stays for the open page.
- **Rate limits and stream caps**: Redis token bucket (Lua) per user; stream count per user in Redis with expiry; global caps per instance (threat-model residual).
- **`X-User-Id` security**: replace the cookie stub with a signed session (or OIDC) in the web app; web → API with mTLS or a signed internal token instead of a bare header; the API refuses requests without it even on loopback (ADR-0005 consequences).

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Constitution IV: reconnect replays from `Last-Event-ID` instead of always refetching the snapshot | Missed `alert.triggered` events must reach the user as toasts; a snapshot shows the state but not which triggers happened while away (ADR-0003, task requirement) | Always refetch: loses the notifications; a `resync` still refetches when replay is impossible |
| Constitution IV / CODING_STANDARDS buffering: alert events applied immediately, only prices buffered | Alert events are rare and user-visible at once (SC-005); prices are high-rate and buffered (250 ms) | Buffer everything: adds up to 250 ms to the trigger toast for no gain |
| Second launch recipe in the harness (W1) | Two independent apps (T-003 Vite + FastAPI, T-004 Next + Nest) must both stay e2e-tested | Switching the single recipe drops T-003's e2e regression |

## Resolved questions

1. Monorepo root `src/` with `apps/*` and `packages/*`; bun as package manager (user).
2. Several serve recipes instead of switching the single one (user) → W1 before implementation.
3. Malformed JSON body → `422 validation_failed` with issue path `""`; 413 body code `payload_too_large`; test endpoint stale tick → `409 stale_tick` (not covered by decisions; contract choices of this plan).
4. Replay start rule kept exactly as D25 (no replay from `first − 1` after an eviction; that is a `resync`).
