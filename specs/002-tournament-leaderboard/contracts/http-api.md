# HTTP API contract: tournament

App: `tournament.api.app:app`. Error body for every non-422 error:

```json
{ "code": "<machine_code>", "detail": "<human readable>" }
```

Identity: header `X-User-Id` matching `^[A-Za-z0-9_-]{1,64}$` (stub, A2). Decimals are JSON strings: plain, no exponent, trailing zeros stripped (`"5150"`, `"0.05"`).

## POST /tournaments/{id}/trades

Headers: `X-User-Id` (required), `Idempotency-Key` (required, `^[A-Za-z0-9_-]{8,64}$`).

Request:

```json
{ "user_id": "alice", "symbol": "BTCUSDT", "side": "buy", "qty": "0.05" }
```

Checks in order (FR-011, research R1): schema (422) → identity (401) → rate limit (429) → tournament (404) → `user_id` == identity (403) → idempotency key present/valid (400), lookup (replay or 409) → trade rules (400 / 201).

| Status | When | Body |
|---|---|---|
| 201 | trade accepted | `{"trade_id": "<uuid4>", "symbol": "BTCUSDT", "side": "buy", "qty": "0.05", "price": "97000", "cash": "5150", "position": "0.05"}` |
| 400 | `cost > cash` | `{"code": "insufficient_cash", ...}` |
| 400 | `qty > position` | `{"code": "insufficient_position", ...}` |
| 400 | well-formed symbol not BTCUSDT/ETHUSDT | `{"code": "unknown_symbol", ...}` |
| 400 | `Idempotency-Key` missing/invalid | `{"code": "idempotency_key_required", ...}` |
| 401 | `X-User-Id` missing/invalid | `{"code": "unauthenticated", ...}` |
| 403 | body `user_id` ≠ identity | `{"code": "forbidden", ...}` |
| 404 | unknown tournament | `{"code": "tournament_not_found", ...}` |
| 409 | known key, different normalised body | `{"code": "idempotency_conflict", ...}` |
| 422 | schema: path id, `user_id`, `symbol`, `side`, `qty` (number, ≤ 0, > 8 decimals, bad form) | Pydantic default |
| 429 | bucket empty | `{"code": "rate_limited", ...}` + `Retry-After: <int seconds>` |

Replay: a known key with an equivalent body returns the stored status and body (201 or one of the three domain 400s). Other outcomes are never stored.

## GET /tournaments/{id}/leaderboard?limit=20

Header `X-User-Id` optional. `limit`: int 1..100, default 20.

```json
{
  "seq": 42,
  "entries": [
    { "rank": 1, "user_id": "bot-07", "pnl_pct": "1.87" },
    { "rank": 2, "user_id": "bot-12", "pnl_pct": "1.20" },
    { "rank": 2, "user_id": "bot-19", "pnl_pct": "1.20" }
  ],
  "standing": { "rank": 23, "user_id": "demo-user", "pnl_pct": "-0.50" }
}
```

| Status | When |
|---|---|
| 200 | ok; `standing` is `null` without header or for a non-participant |
| 401 | `X-User-Id` present but invalid |
| 404 | unknown tournament |
| 422 | bad path id or `limit` |

Data comes from the ranking cached on the last 500 ms tick (ADR-0001).
