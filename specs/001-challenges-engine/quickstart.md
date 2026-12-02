# Quickstart: validate the challenges engine

## Prerequisites

- `uv` installed; Python 3.12 available to uv.

## Verify (definition of done)

```bash
cd backend
uv sync
uv run pytest -q
uv run ruff check .
```

Expected: all tests pass, ruff reports `All checks passed!`.

## Run manually

```bash
cd backend
uv run uvicorn challenges.api.app:app --reload
```

Submit a trade:

```bash
curl -s -X POST localhost:8000/events -H 'content-type: application/json' \
  -d '{"event_id":"e-1","user_id":"u1","type":"trade_closed","pnl":"15.20","volume":"1200","ts":"<now in UTC, ISO 8601 with Z>"}'
```

Expected: `{"rewards": [], "duplicate": false}`. Sending it again returns `"duplicate": true`.

Read progress:

```bash
curl -s localhost:8000/users/u1/challenges -H 'X-User-Id: u1'
```

Expected: three rules, with `daily_10_trades` progress `"1"`. With `X-User-Id: u2` → 403 `forbidden`.

## Scenario map

| Spec scenario | Test file |
|---|---|
| US1 count / no duplicate per day / new day | `tests/unit/test_engine_count.py` |
| US1 volume exactly-at-target | `tests/unit/test_engine_volume.py` |
| US1 streak, reset on loss and on zero, once ever | `tests/unit/test_engine_streak.py` |
| US1 late event into a past window; window edges | `tests/unit/test_engine_count.py`, `tests/unit/test_windows.py` |
| US2 duplicates, mismatch, formatting, ignored type | `tests/unit/test_engine_idempotency.py` |
| US3 progress view | `tests/unit/test_engine_progress.py`, `tests/api/test_get_challenges.py` |
| US4 validation, future, rate limit | `tests/api/test_post_events.py`, `tests/unit/test_rate_limiter.py` |
| Invalid config | `tests/unit/test_rules.py` |
