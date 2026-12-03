# 01: Participants trade in the tournament

**What to build:** A user can buy or sell BTCUSDT / ETHUSDT in the `demo` tournament at the current (moving) price through `POST /tournaments/{id}/trades`. Their first accepted trade makes them a participant with the 10,000 USDT starting deposit. Malformed input, missing or forged identity, unknown tournaments, bursts and overspending or overselling are refused with the codes from the contract. Prefactor first: the existing token-bucket rate limiter becomes shared between the challenges and tournament apps (separate `refactor(T-003)` commit, challenges tests stay green). Spec: US1, US2 (scenarios 1–4, 9, 10), FR-001 – FR-011, FR-015, FR-016, FR-028; plan seams 1, 2, 3 (`format_decimal`), 6, 10, 11; contract `contracts/http-api.md`; research R1–R4, R10.

**Blocked by:** None

**Status:** ready-for-agent

- [ ] Rate limiter moved to the shared package in its own refactor commit; challenges imports and tests updated and green.
- [ ] Settings read once at startup with defaults (capacity 10, refill 5/s, seed `"0"`); every invalid value of the three variables fails startup with an error naming the variable (`TOURNAMENT_SEED_DEMO` is validated here, seeding itself comes in 03).
- [ ] Fixed tournament list (`demo`); malformed id → 422, unknown well-formed id → 404 `tournament_not_found`, no state created.
- [ ] Auth stub is a single seam called inside the handler; check order is exactly FR-011: 422 → 401 → 429 → 404 → 403 → domain (tested: empty body without identity → 422).
- [ ] Body validation per FR-007 incl. boundaries: `qty` 8 vs 9 decimals, `"0"`, leading zero, exponent, JSON number, case-sensitive `symbol`/`side`, extra fields ignored; `unknown_symbol` for well-formed unknown symbols.
- [ ] Trade rules (pure, tested first): buy with `cost == cash` accepted and one step more → `insufficient_cash`; sell `qty == position` accepted, one step more → `insufficient_position`; sell without position rejected; rejected first trade creates no participant.
- [ ] 201 body `{trade_id, symbol, side, qty, price, cash, position}` with exact plain decimal strings (`"5150"`, `"0.05"`), `trade_id` from an injected generator; worked example 0.05 BTC @ 97000 → cash `"5150"`.
- [ ] Per-user token bucket → 429 `rate_limited` with `Retry-After`; refill verified with a controlled clock.
- [ ] Price mock: starts at 97000 / 3500, each 100 ms tick moves by a uniform factor within ±0.02 % rounded to 0.01 half-even; seeded randomness; no floats; started and stopped via lifespan with an injected sleep; a failing tick is logged and the loop continues.
- [ ] Error bodies `{code, detail}` only.
- [ ] `.ai/bin/task verify` → `VERIFY: PASS`.
