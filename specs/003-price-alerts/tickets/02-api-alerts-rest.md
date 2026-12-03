# 02: API: users create, list and cancel their alerts

**What to build:** Through the alerts API a user identified by `X-User-Id` creates alerts (validated, idempotent, rate-limited, at most 20 active, level must be on the far side of the last price), lists them newest first with the snapshot's `lastEventId`, and cancels their own active alerts. Every change is appended to the user's event journal (the stream that reads it comes in 05). Registered as `AlertsModule` only (the module list in `build-app.ts` is shared with ticket 03, which adds `PricesModule`). Last prices come from a `PriceBook` initialised with the start prices; ticket 03 feeds it ticks.

**Spec refs:** US1, US2, FR-004, FR-005, FR-006, FR-007, FR-008, FR-009, FR-011..FR-023, D3, D9, D10, D11, D12, D13, D14, D15, D16, D24, ADR-0002, ADR-0004, R6, R12, R14, T2, T5, T6, T7, T8, T9, T16, T18, T19, T21, contracts/http-api.md, data-model.md

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] Auth guard is the only reader of `X-User-Id`; missing, empty, `a b`, 65 chars → 401 on POST, GET, DELETE; nothing changes.
- [ ] `createAlert` runs exactly the FR-019 order; tests prove each adjacent pair (e.g. no identity + oversized body → 401; empty bucket + missing key → 429; missing key + invalid body → 400; 5 KiB body → 413 before schema; malformed JSON → 422 path `""`).
- [ ] Level side: last 97000 → `crossing_up` 97000 / 90000 and `crossing_down` 97000 / 98000 → 400 `level_already_crossed`; 97000.00000001 up accepted; PriceBook without a price → 503 `price_unavailable`.
- [ ] Alert limit: 21st active → 400 `alert_limit_reached`; after one cancel or trigger a new one is accepted.
- [ ] Idempotency: same key + same normalised body (`"100000.0"` vs `"100000"`, `" tp "` vs `"tp"`) → identical status and body, one alert; different body → 409; stored only 201 / `alert_limit_reached` / `level_already_crossed` (stored rejection replays even after the price moved back); every other outcome leaves the key unused; keys per user; 101st key evicts the oldest.
- [ ] Rate limit: 11 writes at one instant → 11th 429 with `Retry-After`; +200 ms → one more allowed; replays and DELETEs consume tokens; GET does not.
- [ ] `GET /alerts` → `{lastEventId, alerts}`: order `createdAt` desc then `id` desc; `lastEventId` `<epoch>-0` before any event; only own alerts.
- [ ] Retention: the 101st inactive alert evicts the oldest inactive one without an event.
- [ ] DELETE order and outcomes: non-UUID-v4 → 422; unknown or foreign id → 404; active → 200 cancelled with `cancelledAt` and an `alert.cancelled` journal event; again → 200 same body, no event; triggered → 409 `alert_not_active`.
- [ ] Journal: `alert.created` / `alert.cancelled` appended with `seq` from 1 per user; 200 kept.
- [ ] Writes logged with user, alert id and key; errors contain no stack or internals.
- [ ] `.ai/bin/task verify` → `VERIFY: PASS`.
