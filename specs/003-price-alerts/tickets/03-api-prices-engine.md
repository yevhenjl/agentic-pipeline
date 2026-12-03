# 03: API: price service mock and the trigger engine

**What to build:** The alerts API produces price ticks: in `random` mode a seeded random walk for BTCUSDT, ETHUSDT and SOLUSDT every 100 ms, in `manual` mode only through `POST /__test/ticks`, which exists only in manual mode. Every tick is validated and applied to the `PriceBook`. A pure trigger engine (two heaps per symbol) decides which active alerts a tick triggers in O(log n + k), proven by an operation count. Registered as `PricesModule` only (`build-app.ts` module list is shared with ticket 02, which adds `AlertsModule`); wiring triggers into alerts and the journal is ticket 05.

**Spec refs:** US5, FR-024, FR-025, FR-026, FR-027, FR-028, FR-029, D17, D18, D19, D20, D21, D22, ADR-0004, R3, R8, R13, R14, T4, T10, T17, T22, T24, data-model.md#Price tick, data-model.md#Trigger index, contracts/http-api.md

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] `PriceWalk`: start prices 97000 / 3500 / 180; each step within ±0.05 %, rounded to 0.01 half-to-even (test the x.xx5 cases both ways), bigint only; same seed → same sequence; BTC first step moves at most 48.50.
- [ ] `validateTick`: unknown symbol, price `"0"`, `"1e5"`, number, bad `ts`, `ts` equal to or earlier than the previous tick of the symbol → dropped with a logged reason; first tick of a symbol accepted with any valid `ts`.
- [ ] Random mode: an injected scheduler drives 3 ticks per 100 ms; `POST /__test/ticks` → 404.
- [ ] Manual mode: no ticks unless injected; `POST /__test/ticks` → 204 applied, 422 invalid body, 409 `stale_tick` for a non-increasing `ts`; it needs no identity.
- [ ] `TriggerIndex.processTick`: crossing up triggers at price ≥ level (touch included), crossing down at ≤ level; a jump over several levels triggers all of them; result ordered by `createdAt` then `id`; cancelled entries are skipped lazily and never returned; an alert is returned at most once.
- [ ] Complexity: with 10 000 active alerts per side, a tick that triggers nothing does O(1) comparisons, and one that triggers k does ≤ c·(log n + k) comparisons, counted via the heap's comparison counter (not wall time); insert is O(log n).
- [ ] Ticker stops on application shutdown.
- [ ] `.ai/bin/task verify` → `VERIFY: PASS`.
