# 05: API: alerts trigger on ticks and stream to their owner

**What to build:** Ticks now trigger alerts end to end: each tick runs the trigger engine, triggered alerts become `triggered` with the tick's price and time, and an `alert.triggered` event is journaled. `GET /alerts/stream` delivers the user's alert events (live, or replayed after `Last-Event-ID`, or `resync` when replay is impossible), throttled prices of all three symbols, and heartbeats, within per-user and per-connection limits; shutdown closes every stream.

**Spec refs:** US1, US4, FR-021, FR-024, FR-026, FR-030, FR-031, FR-032, FR-033, FR-034, D14, D17, D19, D23, D24, D25, D26, D27, ADR-0003, R4, R7, T11, T15, T20, contracts/sse-stream.md, data-model.md#Alert event (journal and stream), data-model.md#Stream connection (api)

**Blocked by:** 02, 03

**Status:** ready-for-agent

- [ ] Tick → trigger: through HTTP with manual ticks, an active alert triggers once with `triggeredPrice` = tick string and `triggeredAt` = tick `ts`; later recrossings change nothing; several alerts in one tick produce events in `createdAt`, `id` order; creation adds the alert to the index, cancel removes it lazily.
- [ ] Cancel vs crossing tick in both orders → exactly one terminal status and one event.
- [ ] Journal `since` table of `contracts/sse-stream.md` fully tested: absent header, malformed, other epoch, ahead, `0` with journal from 1, `0` after eviction, within, equal to newest, older than the journal.
- [ ] Stream frames match the contract exactly (`id`/`event`/`data` lines, `resync` without data and id, `price` without id); a user receives only their own alert events (two users test).
- [ ] Prices: with injected timers, every 500 ms each symbol's latest price is sent only if changed since the last one sent on that connection; a new connection gets all three on the first run.
- [ ] Heartbeat `: hb` every 10 s; 6th concurrent stream of a user → 429 `too_many_streams` before any stream byte; closing a stream frees the slot.
- [ ] A connection whose unsent data exceeds 1 MiB is closed (tested with a non-reading client or the R4 counter).
- [ ] Application shutdown ends every stream and stops ticker and hub timers.
- [ ] `.ai/bin/task verify` → `VERIFY: PASS`.
