# Data Model: Tournament Leaderboard

All state is in memory in one process (A1, constitution III). Money, prices, quantities and PnL are `Decimal` on the backend and strings on the wire and in the frontend (constitution I). Terms follow `GLOSSARY.md`.

## Backend

### Settings (startup, D3)

| Field | Env | Rule | Default |
|---|---|---|---|
| `rate_limit_capacity: int` | `TOURNAMENT_RATE_LIMIT_CAPACITY` | int ≥ 1 | 10 |
| `rate_limit_refill_per_second: float` | `TOURNAMENT_RATE_LIMIT_REFILL_PER_SECOND` | finite > 0 (tokens, not money) | 5 |
| `seed_demo: bool` | `TOURNAMENT_SEED_DEMO` | exactly `"0"` / `"1"` | `"0"` |

Invalid → `ValueError` naming the variable, at startup. Code constants: `TOURNAMENTS = ("demo",)`, `STARTING_DEPOSIT = Decimal("10000")`, `START_PRICES = {"BTCUSDT": "97000", "ETHUSDT": "3500"}`, `PRICE_TICK_S = 0.1`, `LEADERBOARD_TICK_S = 0.5`, `FEED_TOP = 20`, `MAX_CONNECTIONS = 1000`, `MAX_CLIENT_MESSAGE_BYTES = 4096`.

### Value types and patterns

| Name | Pattern / range |
|---|---|
| `TournamentId` | `^[a-z0-9][a-z0-9-]{0,63}$` |
| `UserId` | `^[A-Za-z0-9_-]{1,64}$` |
| `Symbol` | `^[A-Z0-9]{1,20}$`; known: `BTCUSDT`, `ETHUSDT` |
| `Side` | `buy` \| `sell` |
| `Qty` | JSON string `^(0\|[1-9][0-9]*)(\.[0-9]{1,8})?$`, value > 0 |
| `IdempotencyKey` | `^[A-Za-z0-9_-]{8,64}$` |
| `limit` | int 1..100, default 20 |

### Participant

| Field | Type | Invariant |
|---|---|---|
| `user_id` | `UserId` | unique per tournament |
| `cash` | `Decimal` | ≥ 0; starts at 10000; never quantised |
| `positions` | `dict[Symbol, Decimal]` | each ≥ 0; missing = 0 |

Created only by the first accepted trade (D5) or by seeding (D30).

### Trade (result, not stored as history)

`TradeResult(trade_id: str, symbol, side, qty: Decimal, price: Decimal, cash: Decimal, position: Decimal)` — `cash`/`position` after the trade. Rejections: `InsufficientCash`, `InsufficientPosition`, `UnknownSymbol` (domain outcomes).

Transitions (`execute_trade(participant | None, symbol, side, qty, price) -> TradeResult | Rejection`):

- buy: `cost = qty × price`; `cost ≤ cash` → `cash -= cost`, `position += qty`; else `insufficient_cash`.
- sell: `qty ≤ position` → `position -= qty`, `cash += qty × price`; else `insufficient_position`.
- unknown symbol → `unknown_symbol`. On any rejection, nothing is created or changed.

### Tournament (`LeaderboardBook`)

| Field | Type | Notes |
|---|---|---|
| `id` | `TournamentId` | from `TOURNAMENTS` |
| `participants` | `dict[UserId, Participant]` | |
| `ranking` | `tuple[RankedEntry, ...]` | cached on tick |
| `by_user` | `dict[UserId, RankedEntry]` | index of `ranking` |
| `seq` | `int` | 0 at start; +1 per tick whose displayed ranking changed |

`RankedEntry(rank: int, user_id: UserId, pnl_pct: str, exact: Decimal)`; displayed key = `(user_id, rank, pnl_pct)`.

Tick: `equity = cash + Σ qty × price`; `exact = (equity − 10000) / 10000 × 100`; sort by `(-exact, user_id)`; competition rank on `exact`; `pnl_pct` = 2 decimals ROUND_HALF_UP, `"-0.00"` → `"0.00"`.

### PriceWalk (`PriceService`)

`current(symbol) -> Decimal`; `tick()` multiplies each price by `1 + k / 10^7`, `k ∈ [-2000, 2000]` uniform from injected `Random`, quantised to 0.01 ROUND_HALF_EVEN (research R3).

### IdempotencyStore

Key `(tournament_id, user_id, idempotency_key)` → `StoredOutcome(fingerprint: (symbol, side, qty.normalize()), status: int, body: dict)`. Stored only for 201 and 400 `insufficient_cash` / `insufficient_position` / `unknown_symbol`. Unbounded, no TTL.

### Rate limiter

Shared `TokenBucketLimiter(capacity, refill_per_second).acquire(user_id, now) -> RateDecision(allowed, retry_after_seconds)`; one bucket per authenticated user (across tournaments).

### Feed connection

| Field | Type |
|---|---|
| `tournament_id` | `TournamentId` |
| `user_id` | `UserId \| None` |
| `last_sent` | `View(entries: tuple[Entry, ...], standing: Entry \| None)` |
| `slot` | `LatestSlot[str]` (size 1, newest wins) |

`View` = top 20 + standing for `user_id`. Hub per tournament: `connections: set[FeedConnection]`, ≤ 1000.

## Frontend

### Wire types (after validation, D26)

```ts
interface Entry { rank: number; userId: string; pnlPct: string }   // pnlPct never parsed to number
interface LeaderboardState { seq: number; entries: Entry[]; standing: Entry | null }
type FeedMessage = { type: 'snapshot' | 'update' } & LeaderboardState
```

### Sync state (pure reducer, research R12)

| Field | Type | Notes |
|---|---|---|
| `status` | `'connecting' \| 'syncing' \| 'live' \| 'reconnecting'` | |
| `applied` | `LeaderboardState \| null` | kept across reconnects (shown dimmed) |
| `moves` | `ReadonlyMap<userId, 'up' \| 'down'>` | vs the previous applied state |
| `buffer` | `FeedMessage[]` | messages before the snapshot of this epoch, ≤ 100 |
| `epoch` | `number` | current connection/snapshot attempt; stale responses dropped |
| `attempt` | `number` | backoff exponent; reset by `stable(epoch)` 5 s after a snapshot |

Transitions: `connecting/reconnecting --open--> syncing --snapshot ok--> live`; `syncing --snapshot failed/invalid--> syncing` (retry with backoff); `* --closed--> reconnecting` (reconnect with backoff, `attempt += 1`); `live --stable(epoch)--> live, attempt = 0`.
