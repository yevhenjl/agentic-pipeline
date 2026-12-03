# Implementation Plan: Tournament Leaderboard

**Branch**: `T-003-tournament-leaderboard` | **Date**: 2026-12-03 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/002-tournament-leaderboard/spec.md`; decisions in `.ai/tasks/T-003.decisions.md`; ADR-0001, ADR-0002; [threat-model.md](./threat-model.md).

## Summary

A new backend app `tournament` (in the existing uv project) with a pure domain: trade execution against cash and positions, a random-walk price mock, and a per-tournament leaderboard book that recomputes the full ranking every 500 ms and versions it with `seq`. A FastAPI edge exposes `POST /tournaments/{id}/trades` (auth stub, rate limit, mandatory idempotency key), `GET /tournaments/{id}/leaderboard` and `WS /tournaments/{id}/ws` (full-state snapshot + per-connection updates, at most one per tick). The frontend adds `<Leaderboard tournamentId currentUserId />`: a pure sync reducer (snapshot via REST, updates via WS, `seq` ordering, capped backoff, ▲/▼), a hook over an injected transport, and a table. Shared pieces (rate limiter, backoff) move to `shared/` first.

## Technical Context

**Language/Version**: Python 3.12; TypeScript 7 (strict), React 19.

**Primary Dependencies**: FastAPI (incl. Starlette WebSockets), Pydantic v2, uvicorn (run only). Frontend: React, Vite (dev proxy). No new dependencies.

**Storage**: In-memory dicts in the domain objects; nothing persisted.

**Testing**: pytest (unit on domain seams; API through `TestClient`, WS through `TestClient.websocket_connect` + `client.portal`); Vitest + jsdom + Testing Library with a fake transport, fake scheduler and fixed random.

**Target Platform**: Single-process server on Linux/macOS; modern browsers.

**Project Type**: Web application (`backend/` + `frontend/`).

**Performance Goals**: ≤ 1 WS message per connection per 500 ms; leaderboard tick O(P log P) for P participants (P ≈ 31 in demo); reads O(limit).

**Constraints**: no binary floats for money/prices/qty/PnL; time, scheduling, randomness and ids injected; no real waits in tests; ≤ 1000 WS connections per tournament.

**Scale/Scope**: 1 tournament, 2 symbols, 3 endpoints, 1 component; unbounded in-memory state (Scaling notes).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | How the plan complies | Status |
|---|---|---|
| I. Correct Money | `Decimal` from strings for cash, qty, prices, PnL; JSON strings on the wire; `qty` as a JSON number is 422; price walk and seeding use integer randoms scaled by `Decimal` (research R3, R14). Rounding points stated: price 0.01 HALF_EVEN, PnL 2 dp HALF_UP; cash never rounded. Frontend keeps `pnl_pct` as a string. Tokens of the rate limiter are not money (float allowed, as in T-001). | ✅ |
| II. Test-First on Agreed Seams | Seams listed below; all pure functions take time/random/prices as arguments; tickets order tests before code. | ✅ |
| III. Simplicity | In-memory only; no new deps; scaling only in "Scaling notes". | ✅ |
| IV. Real-Time Discipline | Server throttles (500 ms tick, per-connection diff, slot of 1); client orders by `seq`, buffers WS messages until the snapshot, reconnects with capped backoff and refetches the snapshot. **Deviation**: full state instead of deltas, no gap resync (ADR-0001) → Complexity Tracking. | ⚠️ justified |
| V. Security Baseline | Identity from the auth seam; body `user_id` must match (403); Pydantic at the boundary + client parser; mandatory `Idempotency-Key` (ADR-0002); per-user token bucket on trades; T3 OWASP review in `threat-model.md`. | ✅ |

**Post-design re-check (after Phase 1)**: still ✅ with the IV deviation justified. Research R1 changes *how* auth is wired (called in the handler, not as `Depends`) to keep the FR-011 order; the seam stays one function.

## Test seams

Agreed seams (constitution II). Tests target only these; each listed seam gets its failing tests first.

Backend (`tournament`):

1. `Settings.from_env(env) -> Settings` — defaults, each invalid value names its variable.
2. `execute_trade(participant | None, symbol, side, qty, price) -> TradeResult | Rejection` — pure; boundaries `cost == cash`, `qty == position`, sell without position, unknown symbol, new participant only on success.
3. `format_decimal(d) -> str`, `format_pnl(exact) -> str` — plain strings, trailing zeros, half-up at `x.xx5`, negative zero.
4. `rank(participants, prices) -> tuple[RankedEntry, ...]` — equity, PnL, competition ranks, tie order by `user_id`, rounded-equal but exact-different.
5. `LeaderboardBook.tick(prices)` / `.top(limit)` / `.standing(user_id)` / `.seq` — cache, `seq` increments only on displayed change, reads never recompute.
6. `PriceWalk(start, rng).tick()` / `.current(symbol)` — bounds ±0.02 %, rounding, determinism with a seed.
7. `IdempotencyStore.lookup(scope, key, fingerprint)` / `.store(...)` — replay, conflict, scoping.
8. `view_for(ranking, user_id) -> View`, `LatestSlot` and `FeedHub.publish()` with fake connections — send only on view change, newest replaces older, connection cap.
9. `seed_demo(book, rng)` — 30 bots, equity range, `demo-user` at `-0.50`.
10. `run_periodic(period, action, sleep)` — loops, logs and survives exceptions.
11. HTTP/WS: `create_app(books, prices, limiter, idempotency, clock, trade_ids, authenticate)` via `TestClient` — order of checks (FR-011), every error code, WS handshake refusals, snapshot on connect, 1009.

Shared: `TokenBucketLimiter.acquire(key, now)` (existing tests move with it).

Frontend (`leaderboard`):

12. `parseLeaderboard(raw) -> ParseResult` / `parseFeedMessage(raw)` — never throws; every D26 rule and its boundary.
13. `leaderboardReducer(state, event, random) -> {state, commands}` — snapshot + buffered messages, stale/newer `seq`, invalid message, close → reconnect delays, snapshot failure retry, `stable` reset after 5 s only.
14. `rankMoves(previous, next)` — ▲/▼/none/new, standing row, base after reconnect.
15. `formatPnl(pnlPct) -> {text, tone}` — `+0.49%`, `-1.25%`, `0.00%`.
16. `useLeaderboard({transport, scheduler, random, logger})` — no `setState` on stale/invalid, cleanup on unmount (tested without rendering the table).
17. `<Leaderboard>` with a fake transport — highlight, pinned standing, empty texts, status badge, dimmed when not live.

Shared: `backoffDelay(attempt, random)` (moved from `orderbook/sync.ts`).

## Request flow (`POST /tournaments/{id}/trades`)

1. FastAPI validates path id, body (`TradeIn`) → 422. Headers are read raw (`str | None`), so nothing else fails here (research R1).
2. `authenticate(x_user_id)` → user or 401 `unauthenticated`.
3. `limiter.acquire(user, clock())` → 429 `rate_limited` + `Retry-After`.
4. Tournament in `books` → else 404 `tournament_not_found`.
5. `body.user_id == user` → else 403 `forbidden`.
6. `Idempotency-Key` valid → else 400 `idempotency_key_required`; `store.lookup` → stored response, or 409 `idempotency_conflict`.
7. `execute_trade(book.participants.get(user), …, prices.current(symbol))` → apply to the book, store the outcome if it is a domain outcome, respond 201 / 400.

Steps 4–7 have no `await` between read and write of shared state (A1, CODING_STANDARDS race rule).

## Leaderboard and feed flow

- Price task: every 100 ms `prices.tick()`.
- Leaderboard task: every 500 ms, for each book: `book.tick(prices.snapshot())`, then `await hub.publish(book)`: for each connection, `view = view_for(book.ranking, conn.user_id)`; if `view != conn.last_sent` → `conn.slot.put(update(seq, view))`, `conn.last_sent = view`.
- On WS connect: validate → reserve → accept → send `snapshot` from the cache → start sender task and receive loop (research R7, R8).

## Frontend flow

`useLeaderboard` owns a controller (same pattern as `useOrderBook`) that feeds transport events into `leaderboardReducer` and runs its commands with the injected scheduler; it calls `setState` only when the reducer returns a new `applied`/`status`. `<Leaderboard>` builds the real transport from props by default and accepts an injected one for tests. `App` mounts `<Leaderboard tournamentId="demo" currentUserId="demo-user" />`.

## Project Structure

### Documentation (this feature)

```text
specs/002-tournament-leaderboard/
├── spec.md
├── threat-model.md
├── plan.md              # this file
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── http-api.md
│   └── ws-feed.md
├── checklists/requirements.md
└── tickets/             # to-tickets output (BREAKDOWN: tickets)
```

### Source Code (repository root)

```text
backend/
├── pyproject.toml                    # hatch packages += src/shared, src/tournament
├── src/shared/
│   ├── __init__.py
│   └── rate_limiter.py               # moved from challenges/domain (D2)
├── src/challenges/...                # imports updated only
├── src/tournament/
│   ├── __init__.py
│   ├── config.py                     # constants, Settings.from_env
│   ├── domain/
│   │   ├── decimals.py               # format_decimal, format_pnl
│   │   ├── trading.py                # Participant, execute_trade, TradeResult, Rejection
│   │   ├── prices.py                 # PriceService protocol, PriceWalk
│   │   ├── ranking.py                # rank, RankedEntry, LeaderboardBook
│   │   ├── idempotency.py            # IdempotencyStore
│   │   └── seeding.py                # seed_demo
│   └── api/
│       ├── app.py                    # create_app, lifespan, routes, build_default_app, app
│       ├── auth.py                   # authenticate (stub seam)
│       ├── schemas.py                # TradeIn, TradeOut, LeaderboardOut, ErrorOut, ApiError
│       ├── feed.py                   # FeedHub, FeedConnection, LatestSlot, view_for
│       └── periodic.py               # run_periodic
└── tests/
    ├── unit/test_rate_limiter.py     # moved import
    └── tournament/
        ├── conftest.py               # FakeClock, fixed rng, id generator, app factory
        ├── unit/  test_config, test_decimals, test_trading, test_ranking, test_book,
        │          test_prices, test_idempotency, test_feed, test_seeding, test_periodic
        └── api/   test_trades, test_idempotency_api, test_leaderboard_api, test_ws

frontend/
├── vite.config.ts                    # server.proxy /api → :8000 (ws: true, rewrite)
└── src/
    ├── shared/backoff.ts (+ test)    # moved from orderbook/sync.ts (D25)
    ├── leaderboard/
    │   ├── messages.ts (+ test)      # parsers (D26)
    │   ├── sync.ts (+ test)          # leaderboardReducer, rankMoves
    │   ├── format.ts (+ test)        # formatPnl
    │   ├── transport.ts              # LeaderboardTransport, createHttpWsTransport
    │   ├── useLeaderboard.ts (+ test)
    │   ├── Leaderboard.tsx (+ test)
    │   └── Leaderboard.css
    └── App.tsx (+ test)              # adds the leaderboard next to the order book
```

**Structure Decision**: existing `backend/` uv project and `frontend/` Vite app; `tournament` is a sibling of `challenges` with the same `domain/` (pure) vs `api/` (edge) split; frontend feature folder `leaderboard/` mirrors `orderbook/`.

## Scaling notes

Not built (constitution III).

- **Persistence (PostgreSQL)**: `participants(tournament_id, user_id, cash numeric, PK(...))`, `positions(tournament_id, user_id, symbol, qty numeric CHECK (qty >= 0))`, `trades(trade_id PK, …, price numeric)`, `idempotency_keys(tournament_id, user_id, key, fingerprint, status, body jsonb, created_at, PK(tournament_id, user_id, key))`. Trade = one transaction: `SELECT … FOR UPDATE` on the participant (or `UPDATE … SET cash = cash - :cost WHERE cash >= :cost`), insert trade and idempotency row; a unique-violation on the key means a concurrent duplicate → read and replay.
- **Idempotency TTL**: expire keys after 24 h (cron delete or Redis `SET NX EX`); bounds memory/storage (T17).
- **Multiple instances**: trades are stateless against the DB. The leaderboard has one writer per tournament (leader election or sharding tournaments by hash) that computes the ranking every 500 ms and publishes `{seq, ranking}` to Redis pub/sub or Kafka (key = tournament). Every API instance keeps the last ranking in memory, serves REST from it and diffs views for its own WS connections — exactly today's hub, fed from the bus instead of a local tick. Full state means a lost or reordered bus message is harmless (ADR-0001); `seq` stays monotonic because only the writer assigns it.
- **Ranking at scale**: Redis sorted set (`ZADD` by exact PnL, `ZREVRANGE` for the top, `ZREVRANK` + tie-group count for competition rank) when participants reach ~10⁵.
- **Prices**: a real price feed service publishing ticks to the bus; the 500 ms writer reads the latest price per symbol.
- **Rate limiting**: token bucket in Redis (atomic Lua), keyed by user.
- **Connections**: per-instance cap plus a load-balancer limit; WS needs no stickiness (snapshot on connect).
- **Auth**: replace the `authenticate` seam with token validation; the WS handshake reads the token from a cookie or subprotocol and checks `Origin` (threat-model residual).
- **Audit**: log every accepted trade (`trade_id`, user, key, price) to an append-only store (T13).

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Constitution IV: full-state versioned messages instead of snapshot + deltas with gap resync | Messages are personalised (standing) and the send slot keeps only the newest update, so a shared `seq` with deltas would produce false gaps; a top of 20 rows is smaller than any delta protocol (ADR-0001) | Deltas + per-tournament `seq`: false gaps; per-connection `seq`: cannot be aligned with the REST snapshot |
| CODING_STANDARDS "high-frequency feeds are buffered and flushed on a timer" not applied (D27) | The server caps the feed at 2 msg/s per connection, so one `setState` per applied message is bounded; a flush timer would add latency and a timer to test for no gain | Ref buffer + flush timer: extra moving part for a low-rate feed |

## Resolved questions

1. Q1 (research R1): FR-011 order kept (422 before 401); headers are read raw and the handler calls the `authenticate` seam. No spec amendment.
2. Q2: `App` mounts the leaderboard next to the existing order-book demo; the order-book demo and its tests stay.
3. Breakdown: 6 tickets as listed in `tickets/`.
