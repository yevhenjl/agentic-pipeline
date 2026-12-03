# Quickstart: Tournament Leaderboard

Validation guide. Contracts: [http-api.md](./contracts/http-api.md), [ws-feed.md](./contracts/ws-feed.md).

## Automated checks

```bash
.ai/bin/task verify          # backend pytest + ruff, frontend test + tsc + lint; expect VERIFY: PASS
```

## Run end to end

```bash
.ai/bin/task serve           # recipe in .ai/serve.env: backend with TOURNAMENT_SEED_DEMO=1, Vite proxies /api (HTTP + WS)
.ai/bin/task e2e             # Playwright tests for every scenario below without [manual]
```

Scenarios are the contract of `.ai/bin/task e2e` and the browser check in `/task-review`.
Each one without `[manual]` has an e2e test with its ID in the title.

### T-003-QS1: First load reaches live

Open the app as `demo-user` on the seeded demo. The status goes `connecting` → `syncing` → `live`;
the table "Leaderboard" shows 20 rows, each PnL reads `+x.xx%`, `-x.xx%` or `0.00%` [US6-2, D29].

### T-003-QS2: Live data moves

Keep the page open. Within ~10 s at least one PnL value changes and ▲ / ▼ appear in some rows [SC-009, US5-5].

### T-003-QS3: Current user is highlighted or pinned

`demo-user` (`-0.50%` at start) is either a highlighted row inside the top 20, or a highlighted row
pinned under the separator with its rank (> 20); never both at once [US5-1, US5-2, D29].

### T-003-QS4: Recovery after an outage longer than the first retry

From `live`, stop the backend (`.ai/bin/task serve stop-backend`). The status becomes `reconnecting`, the last
table stays visible and dimmed. Keep the backend down for at least 3 s, so several reconnect attempts fail
(delays ~500, 1000, 2000 ms …). Start it (`.ai/bin/task serve start-backend`): the status returns to `live`
within 12 s and the table is no longer dimmed, with fresh data [US5-8, US5-9, US5-10, D25].

### T-003-QS5: Empty tournament [manual]

Start the backend without `TOURNAMENT_SEED_DEMO`. The view shows "No participants yet" and
"You have not traded in this tournament yet"; status `live`; no console errors [US5-3, US6-3].

### T-003-QS6: Narrow window and clean console [manual]

At ~375 px width the leaderboard stays readable (no overlapping columns, status visible); during QS1–QS4 the
console has no errors except expected failed requests while the backend is down [NFR].

### T-003-QS7: First trade on an empty tournament

Start the backend without `TOURNAMENT_SEED_DEMO` and open the app as `demo-user` (empty state, see QS5). Send a trade
for `demo-user` through the API (`POST /tournaments/demo/trades`, as in "Manual API probes"). Within 2 s, with
no reload, the table shows the row `1 demo-user` highlighted, and "No participants yet" and "You have not traded in
this tournament yet" are gone [SC-003, US5-1, US5-3].

### T-003-QS8: No horizontal scroll at 375 px

With a 375 × 800 viewport on the seeded demo, the page has no horizontal scroll (`scrollWidth ≤ innerWidth`), and
the leaderboard's status badge and ▲ / ▼ column lie fully inside the viewport [NFR].

## Manual API probes

```bash
# trade (worked example)
curl -s -X POST localhost:8000/tournaments/demo/trades \
  -H 'X-User-Id: alice' -H 'Idempotency-Key: alice-0001' -H 'Content-Type: application/json' \
  -d '{"user_id":"alice","symbol":"BTCUSDT","side":"buy","qty":"0.05"}'
# → 201, price ≈ 97000, cash = 10000 − 0.05 × price

# same request again → identical body (replay); different qty with same key → 409 idempotency_conflict
# body user_id "bob" → 403; no X-User-Id → 401; qty 0.05 as number → 422

curl -s 'localhost:8000/tournaments/demo/leaderboard?limit=5' -H 'X-User-Id: alice'
# → {"seq": n, "entries": [5 rows], "standing": {... "user_id": "alice" ...}} (after ≤ 500 ms)
curl -s 'localhost:8000/tournaments/demo/leaderboard?limit=101'   # → 422
curl -s 'localhost:8000/tournaments/nope/leaderboard'             # → 404 tournament_not_found
```

## Startup validation

```bash
TOURNAMENT_SEED_DEMO=true uv run uvicorn tournament.api.app:app   # fails: names TOURNAMENT_SEED_DEMO
TOURNAMENT_RATE_LIMIT_CAPACITY=0 uv run uvicorn tournament.api.app:app   # fails: names the variable
```
