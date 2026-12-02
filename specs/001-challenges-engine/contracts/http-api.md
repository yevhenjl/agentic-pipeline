# HTTP API contract

Error body for every non-422 error:

```json
{ "code": "<machine_code>", "detail": "<human readable>" }
```

## POST /events

Submits one event. Caller identity comes from `get_current_caller` (stub: `"trading-system"`).

Request:

```json
{ "event_id": "e-123", "user_id": "u1", "type": "trade_closed",
  "pnl": "15.20", "volume": "1200", "ts": "2026-12-02T10:00:00Z" }
```

- All fields required. `pnl` and `volume` are JSON strings matching `-?[0-9]{1,12}(\.[0-9]{1,8})?` (research R13); `volume > 0`; `ts` is an ISO 8601 extended-form string `YYYY-MM-DDTHH:MM:SS[.f{1,6}]` with an offset `Z` or `±HH:MM` (unix timestamps and basic/compact form rejected; a `ts` that overflows on conversion to UTC → 422). `event_id`, `user_id`, `type` are non-empty strings. Extra fields are ignored.

Responses:

| Status | When | Body |
|---|---|---|
| 200 | processed or ignored type | `{"rewards": [Reward...], "duplicate": false}` |
| 200 | known `event_id` | `{"rewards": [], "duplicate": true}` |
| 400 | `ts > now + future_tolerance` | `{"code": "event_in_future", ...}` |
| 422 | schema violation | Pydantic default |
| 429 | bucket empty | `{"code": "rate_limited", ...}` + `Retry-After: <int seconds>` header |

Reward:

```json
{ "rule_id": "daily_10_trades", "user_id": "u1", "window_key": "day:2026-12-02", "event_id": "e-123" }
```

`window_key` is `null` for `profit_streak`.

## GET /users/{id}/challenges

Current user from `get_current_user` (stub: `X-User-Id` header).

| Status | When | Body |
|---|---|---|
| 200 | `{id}` == current user | list below, one entry per rule, in config order |
| 401 | no current user | `{"code": "unauthenticated", ...}` |
| 403 | `{id}` != current user | `{"code": "forbidden", ...}` |

```json
[
  { "rule_id": "daily_10_trades",   "progress": "4",     "target": "10",    "completed": false },
  { "rule_id": "weekly_volume_50k", "progress": "12000", "target": "50000", "completed": false },
  { "rule_id": "streak_3_profit",   "progress": "3",     "target": "3",     "completed": true }
]
```

Window rules report the window containing `clock()`.
