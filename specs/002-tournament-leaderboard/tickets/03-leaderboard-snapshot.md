# 03: Leaderboard snapshot and demo seeding

**What to build:** Anyone can request `GET /tournaments/{id}/leaderboard?limit=N` and get the ranking cached on the last 500 ms tick with its version `seq` and, for an identified user, their standing. With `TOURNAMENT_SEED_DEMO=1` the `demo` tournament starts with 30 bots and `demo-user`, so the leaderboard is populated and moves with prices. Spec: US3, US6 (scenarios 1, 3), FR-017 – FR-022, FR-036; ADR-0001; plan seams 3 (`format_pnl`), 4, 5, 9; contract `contracts/http-api.md`; research R2, R5, R14.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] Equity and PnL % per FR-017; worked example: cash 5150 + 0.05 BTC at 97970 → `"0.49"`.
- [ ] PnL formatting: 2 decimals half-up (tested at `x.xx5`, positive and negative), `"-0.00"` → `"0.00"`.
- [ ] Competition ranking on exact PnL (1, 2, 2, 4), ties ordered by `user_id`; exact 0.004 vs 0.001 → ranks 1 and 2, both `"0.00"`.
- [ ] Ranking recomputed only on the 500 ms tick (lifespan task, injected sleep); `seq` starts at 0 with no entries, +1 only on a tick where participants, any rank or any rounded PnL changed; reads never recompute (a trade is invisible until the next tick).
- [ ] Response `{seq, entries, standing}`; `limit` default 20, 1 and 100 accepted, 0 / 101 / non-int → 422; `limit` inside a tie cuts by position.
- [ ] `standing`: null without `X-User-Id` or for a non-participant; filled for a participant inside and outside the top; invalid header → 401; unknown tournament → 404.
- [ ] Seeding (seeded random, direct state, no trades): `bot-01`…`bot-30` with equity in [9800, 10200], 0–100 % in BTC/ETH at start prices, no floats; `demo-user` with cash 9950, no positions, PnL `"-0.50"`; with seed `"0"` the tournament is empty.
- [ ] `.ai/bin/task verify` → `VERIFY: PASS`.
