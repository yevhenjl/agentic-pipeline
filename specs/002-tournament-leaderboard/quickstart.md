# Quickstart: Tournament Leaderboard

Validation guide. Contracts: [http-api.md](./contracts/http-api.md), [ws-feed.md](./contracts/ws-feed.md).

## Automated checks

```bash
.ai/bin/task verify          # backend pytest + ruff, frontend test + tsc + lint; expect VERIFY: PASS
```

## Run end to end

```bash
cd backend && TOURNAMENT_SEED_DEMO=1 uv run uvicorn tournament.api.app:app --port 8000
cd frontend && npm run dev   # Vite proxies /api (HTTP + WS) to :8000
```

Open the dev URL. Expected:

1. Status goes `connecting` → `syncing` → `live`; the table "Leaderboard" shows 20 bots with `+x.xx%` / `-x.xx%`.
2. Within ~10 s rows show ▲ / ▼ and values change (SC-009).
3. `demo-user` (`-0.50%`) is either highlighted inside the top or pinned under the separator, and switches over time.
4. Stop the backend: status `reconnecting`, table stays dimmed. Restart it: status returns to `live` within the backoff delay (≤ 12 s).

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
