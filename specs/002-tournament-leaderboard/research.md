# Research: Tournament Leaderboard

Phase 0 of `/speckit-plan`. Technical direction from the user: same stack as T-001 (Python 3.12, FastAPI, Pydantic v2, pytest, uv, ruff; React 19 + TS strict, Vite, Vitest, oxlint). No NEEDS CLARIFICATION was left in Technical Context; the items below record the technical choices the decisions left open.

## R1. Request order vs FastAPI dependency resolution (FR-011)

- **Finding**: FastAPI calls dependencies while it collects request validation errors and raises the 422 only after the dependencies run. An auth dependency that raises therefore wins over a 422 (checked in this repo with FastAPI 0.165: a POST with an empty body and no `X-User-Id` returns 401).
- **Decision**: route parameters only *extract* raw values (`X-User-Id: str | None`, `Idempotency-Key: str | None`); the handler calls the auth seam `authenticate(raw_header) -> str` itself. Order is then exactly FR-011: 422 (body, path, query) → 401 → 429 → 404 → 403 → idempotency → domain. The seam is still one function (`tournament.api.auth`), injected into `create_app`, so replacing it with real auth is one change (A2).
- **Alternatives**: keep auth as `Depends` and amend FR-011 to "auth before 422" (rejected by the user: no spec amendment).

## R2. Exact decimals and the decimal context

- **Decision**: `Decimal` from strings everywhere; default 28-digit context. Every accepted trade has `cost ≤ cash`, and cash stays in the 10⁴–10⁵ range with at most 10 fractional digits (qty 8 + price 2), so accepted values need ≤ 18 significant digits and are exact. A huge `qty` (allowed by the regex) may be rounded in the context, but it is only ever compared to cash/position and rejected; no state is written.
- **Output**: `format(d.normalize(), "f")` for D12 (`Decimal("5150.00")` → `"5150"`, `Decimal("0.000")` → `"0"`). PnL: `quantize(Decimal("0.01"), ROUND_HALF_UP)`; if the quantized value equals zero, emit `"0.00"` (drops the sign of `-0.00`, D15).
- **Alternatives**: quantising cash (rejected in D8); a bigger context (unneeded).

## R3. Price random walk without floats (D14)

- **Decision**: factor = `1 + Decimal(rng.randint(-2000, 2000)) / Decimal(10_000_000)` (uniform over ±0.02 % in 1e-7 steps), new price = `(price × factor).quantize(Decimal("0.01"), ROUND_HALF_EVEN)`. `rng` is an injected `random.Random(seed)`.
- **Rationale**: discrete uniform is indistinguishable from continuous at this scale and keeps constitution I.
- **Alternatives**: `rng.uniform` → float (rejected).

## R4. Background ticks and test control

- **Decision**: domain objects expose synchronous `tick()` methods (`PriceWalk.tick()`, `LeaderboardBook.tick(prices)`), and the feed hub exposes `async publish()`. A tiny edge helper `run_periodic(period_s, action, sleep)` loops `await sleep(period)` → `action()`; exceptions are logged and the loop continues. `lifespan` starts two such tasks (100 ms price, 500 ms leaderboard+publish) and cancels them on shutdown.
- **Tests** call `tick()` / `publish()` directly; `run_periodic` gets one test with a fake `sleep`. No real waits (NFR).
- **Alternatives**: APScheduler (dependency, rejected by constitution III).

## R5. Leaderboard cache and `seq` (D17, ADR-0001)

- **Decision**: per tournament a `LeaderboardBook` holds participants and the cached `Ranking` (tuple of `RankedEntry(rank, user_id, pnl_pct: str, exact: Decimal)`) plus `seq`. On tick: compute equity with one consistent price snapshot, sort by `(-exact, user_id)`, assign competition ranks on exact values, format PnL. If the displayed tuple `(user_id, rank, pnl_pct)` list differs from the cached one, `seq += 1`. Reads (`top(limit)`, `standing(user_id)`) never recompute.
- **Index**: a `dict[user_id, RankedEntry]` built on each tick for O(1) standing.

## R6. Idempotency store (D9, ADR-0002)

- **Decision**: `IdempotencyStore` = `dict[(tournament_id, user_id, key), StoredOutcome(fingerprint, status, body)]`. Fingerprint = `(symbol, side, qty.normalize())` of the validated body (user_id already equals the scope). Lookup happens after the 403 check; storing happens right after the domain call, with no `await` in between (A1).
- **Alternatives**: hashing the JSON body (formatting-sensitive, rejected by D9).

## R7. WebSocket handshake rejection and limits (D19, D22)

- **Decision**: validate `user_id` query, tournament and the connection count, then reserve the slot (register) and only then `await websocket.accept()`. Rejection = `await websocket.close(code=1008)` before accept; Starlette answers the handshake with HTTP 403. Check-and-reserve has no `await` between, so the 1000 cap is exact.
- **Client messages**: a receive loop reads `websocket.receive()`; text/bytes length > 4096 bytes (UTF-8) → `close(1009)`; otherwise log at info and ignore. The server's own `ws_max_size` stays at the uvicorn default (16 MiB), above our check.

## R8. Per-connection send queue of size 1 (D21)

- **Decision**: `LatestSlot` (value + `asyncio.Event`): `put(msg)` overwrites, `get()` waits and clears. One sender task per connection drains it with `send_text`. The initial snapshot is sent directly before the sender starts. On disconnect the sender is cancelled and the slot reserved in R7 is released.
- **View diff**: a pure function `view_for(ranking, user_id) -> View(entries, standing)`; the hub keeps `last_sent: View` per connection and puts an `update` only when `view != last_sent`.

## R9. WebSocket tests

- **Decision**: pure parts (`view_for`, diffing, `LatestSlot`) get unit tests. Hub behaviour ("no send between ticks", "no send when unchanged", "newest replaces older") is tested with fake connection objects recording sends. End-to-end WS tests use `TestClient.websocket_connect` inside `with TestClient(app) as client`, triggering ticks through `client.portal.call(...)`, and only assert messages that must arrive (never "no message", which would block).

## R10. Rate limiter reuse (D2)

- **Decision**: move `TokenBucketLimiter` / `RateDecision` from `challenges.domain.rate_limiter` to `shared.rate_limiter` in a refactor commit (`refactor(T-003): ...`), update challenges imports, add `src/shared` and `src/tournament` to hatch `packages`. Challenges tests must stay green in that commit.

## R11. Frontend transport and dev proxy (D23)

- **Decision**: a `LeaderboardTransport` interface shaped like the order-book `FeedTransport` (`connect`, `close`, `subscribe(handlers)`, `fetchSnapshot(): Promise<string>`) plus a real implementation over `WebSocket` and `fetch` (`/api/tournaments/{id}/leaderboard?limit=20` with `X-User-Id`, `ws(s)://<host>/api/tournaments/{id}/ws?user_id=`). Vite `server.proxy['/api'] = { target: 'http://localhost:8000', ws: true, rewrite: strip '/api' }`. Tests use a fake transport and the existing `Scheduler` abstraction (moved to `shared/` together with backoff only if both features need it; otherwise imported from `orderbook/transport`).

## R12. Frontend sync state machine (D24, D25, D27, D28)

- **Decision**: pure `leaderboardReducer(state, event, random) -> {state, commands}` in the style of `orderbook/sync.ts`. Events: `open`, `message`, `snapshot(epoch)`, `snapshotFailed(epoch)`, `closed`, `stable(epoch)`. Commands: `fetchSnapshot(epoch, delayMs)`, `reconnect(delayMs)`, `startStableTimer(epoch, 5000)`, `log`. State: `status`, `applied: {seq, entries, standing} | null`, `previous ranks` (for ▲/▼), `buffer` (messages before the snapshot, capped at 100 — older dropped, they are full state anyway), `epoch`, `attempt`.
- **Indicators**: pure `rankMoves(prevRanks: Map<userId, rank>, next) -> Map<userId, 'up'|'down'>`; computed once per applied state and stored in it, so stale/invalid messages leave the same object and cause no `setState` (D27).
- **Backoff**: `backoffDelay(attempt, random)` moved to `shared/backoff.ts` (refactor commit, D25); order-book tests stay green.

## R13. No client flush timer (D27) vs CODING_STANDARDS "high-frequency feeds are buffered"

- **Decision**: the leaderboard feed is not high-frequency: the server sends at most 2 messages/s per connection (FR-025, SC-004). One `setState` per applied message is bounded by that. Recorded in Complexity Tracking.

## R14. Demo seeding without floats (D30)

- **Decision**: with `random.Random(seed)`: equity = `Decimal(rng.randint(980_000, 1_020_000)) / 100`; invested share = `randint(0, 100) / 100`; BTC share of that = `randint(0, 100) / 100`; qty = `(amount / start_price).quantize(Decimal("1e-8"), ROUND_DOWN)`; cash = equity − Σ qty × start_price (exact). `demo-user`: cash 9950, no positions. Seeding writes participants directly into the `demo` book at startup.
