# Data Model: Price Alerts

All state is in memory in one alerts API process (spec Assumptions). Prices and levels are decimal strings on the wire and scaled bigints (×10⁸) inside (R3). Formats are shared constants in `@alerts/contracts`.

## Formats

| Name | Rule |
|------|------|
| `Symbol` | exactly `BTCUSDT` \| `ETHUSDT` \| `SOLUSDT` |
| `Condition` | exactly `crossing_up` \| `crossing_down` |
| `Decimal` (level, price) | `^(0\|[1-9][0-9]{0,11})(\.[0-9]{1,8})?$`, value > 0 |
| `Time` | `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$` |
| `UserId` | `^[A-Za-z0-9_-]{1,64}$` |
| `AlertId` | UUID v4: `^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$` |
| `IdempotencyKey` | `^[A-Za-z0-9_-]{8,64}$` |
| `EventId` | `^[0-9a-z]{8}-(0\|[1-9][0-9]{0,15})$` (`<epoch>-<seq>`) |
| `Note` | trimmed; 1..140 characters, no `\p{Cc}`; empty after trim → `null` |

## Price tick

| Field | Type | Notes |
|-------|------|-------|
| `symbol` | Symbol | |
| `price` | Decimal | unchanged string; becomes `triggeredPrice` |
| `ts` | Time | strictly later than the previous accepted tick of the symbol (FR-028) |

**PriceBook** (api): per symbol `{lastPrice: string, lastPriceScaled: bigint, lastTs: Time \| null}`. Initialised with start prices (BTCUSDT 97000, ETHUSDT 3500, SOLUSDT 180) in both modes; `lastTs = null` until the first tick. "No tick yet" (FR-014 → `503 price_unavailable`) cannot happen with start prices; it remains a domain rule for a PriceBook built without a start price (tested at unit level).

## Alert

| Field | Type | Rules |
|-------|------|-------|
| `id` | AlertId | injected generator |
| `symbol` | Symbol | |
| `condition` | Condition | |
| `level` | Decimal | canonical form (FR-008) |
| `note` | string \| null | Note rules |
| `status` | `active` \| `triggered` \| `cancelled` | |
| `createdAt` | Time | service clock |
| `triggeredAt` | Time \| null | tick `ts`; non-null iff `triggered` |
| `triggeredPrice` | Decimal \| null | tick price unchanged; non-null iff `triggered` |
| `cancelledAt` | Time \| null | service clock; non-null iff `cancelled` |

State transitions (FR-009):

```text
active --tick crosses--> triggered   (terminal)
active --owner cancels--> cancelled  (terminal)
cancelled --owner cancels--> cancelled (no change, 200)
triggered --owner cancels--> 409 alert_not_active
```

Ordering of a list: `createdAt` desc, then `id` desc. Ordering of triggers in one tick: `createdAt` asc, then `id` asc.

## UserAlerts (api, per user)

- `alerts: Map<AlertId, Alert>` — ≤ 20 active + ≤ 100 inactive.
- `retain(alerts) -> alerts` (contracts, pure, FR-023): keep all active; of inactive keep the 100 newest by (`createdAt`, `id`) desc; used by api after every change and by the web reducer after every applied event.
- `journal: AlertEvent[]` — last 200 events, `seq` from 1, `nextSeq`.
- `idempotency: Map<key, {fingerprint, status, body}>` — insertion-ordered, ≤ 100 (oldest evicted).
- `bucket: {milliTokens, updatedAt}` — token bucket (R12).
- `streams: Set<StreamConnection>` — ≤ 5.

Fingerprint = JSON of the normalised body `{symbol, condition, level (canonical), note (trimmed or null)}`.

## Trigger index (api, per symbol)

- `up`: min-heap of active `crossing_up` alerts, key (`levelScaled`, `createdAt`, `id`).
- `down`: max-heap of active `crossing_down` alerts, key `levelScaled` desc, then (`createdAt`, `id`) asc.
- Cancelled alerts stay in the heap and are discarded when they reach the top (lazy delete).
- Invariant (ADR-0004): every `up` entry > last price; every `down` entry < last price, before each tick is applied.

## Alert event (journal and stream)

| Event | `id` | `data` |
|-------|------|--------|
| `alert.created` | `<epoch>-<seq>` | full Alert |
| `alert.cancelled` | `<epoch>-<seq>` | full Alert |
| `alert.triggered` | `<epoch>-<seq>` | full Alert |
| `price` | — | `{symbol, price, ts}` |
| `resync` | — | — (no `data` line) |

`epoch`: 8 chars `[0-9a-z]`, random per process. `<epoch>-0` = "no events yet". Retention evictions produce no event.

## List snapshot (`GET /alerts`)

`{lastEventId: EventId, alerts: Alert[]}`, both taken without any suspension point between them.

## Stream connection (api)

`{userId, res, lastSentPrice: Map<Symbol, string>, unsentBytes}`; heartbeat and price timers are per hub, not per connection.

## Web page state (client reducer)

| Field | Meaning |
|-------|---------|
| `alerts` | list in server order, after `retain` |
| `lastApplied` | `{epoch, seq}` of the last applied alert event or snapshot `lastEventId` |
| `connection` | `connecting` \| `live` \| `reconnecting` |
| `pendingResync` | true from `resync` / gap until the new snapshot is applied |
| `attempt` | backoff attempt counter |
| `openedAt` | when the current stream opened (backoff reset after 5 s) |
| `prices` | latest price string per symbol (flushed every 250 ms from a ref) |
| `toasts` | queue: `{id, text, note, expiresAt}`; ≤ 3 visible, rest as "+N more" |
| `banner` | "Could not load alerts" or none |

Form state: `{symbol, condition, level, note, idempotencyKey, inFlight, fieldErrors, formError}`. Key policy (FR-044): new key on any field change and after a final response (2xx/4xx); same key after 5xx, timeout or network error.
