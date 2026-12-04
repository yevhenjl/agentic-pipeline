# Contract: Alerts HTTP API

Two layers with the same paths:

- **Alerts API** (internal, `127.0.0.1:4000` by default): `/alerts`, `/alerts/:id`, `/alerts/stream`, and in manual mode `/__test/ticks`.
- **Web relay** (public, web app origin): `/api/alerts` → `/alerts`, `/api/alerts/:id` → `/alerts/:id`, `/api/alerts/stream` → `/alerts/stream`. Nothing else is relayed (`/__test/*` never).

Formats: `data-model.md#Formats`. All bodies are JSON (`application/json; charset=utf-8`) except the stream (`sse-stream.md`).

## Identity

- Browser → web: cookie `uid` (`HttpOnly; SameSite=Lax; Path=/`), value `UserId`. Set only by the sign-in Server Action.
- Web → API: header `X-User-Id: <uid>` set by the relay from a valid cookie; any browser-sent `X-User-Id` is dropped. No or invalid cookie → no header.
- API: one guard; missing/invalid header → `401 {"code":"unauthenticated","detail":"…"}`.

## Error bodies

| Status | Body |
|--------|------|
| 400 / 404 / 409 / 503 | `{"code","detail"}` |
| 401 | `{"code":"unauthenticated","detail"}` |
| 413 | `{"code":"payload_too_large","detail"}` |
| 422 | `{"code":"validation_failed","detail","issues":[{"path":"level","message":"…"}]}` (`path` dot-joined; `""` for the whole body) |
| 429 | `{"code":"rate_limited","detail"}` + `Retry-After: <seconds ≥ 1>`; stream: `{"code":"too_many_streams","detail"}` |
| 500 | `{"code":"internal","detail":"Internal error"}` |
| 502 (relay) | `{"code":"upstream_unavailable","detail"}` |
| 504 (relay) | `{"code":"upstream_timeout","detail"}` |

## `POST /alerts`

Headers: `X-User-Id` (from relay), `Idempotency-Key` (required), `Content-Type: application/json`.

Body (unknown fields stripped):

```json
{ "symbol": "BTCUSDT", "condition": "crossing_up", "level": "100000.50", "note": "  take profit " }
```

Order (FR-019): 401 → 429 → 400 `idempotency_key_required` → 413 → 422 → replay / 409 `idempotency_conflict` → 400 `alert_limit_reached` → 503 `price_unavailable` → 400 `level_already_crossed` → 201.

`201`:

```json
{ "id": "3b1f…", "symbol": "BTCUSDT", "condition": "crossing_up", "level": "100000.5",
  "note": "take profit", "status": "active", "createdAt": "2026-12-03T10:00:00.000Z",
  "triggeredAt": null, "triggeredPrice": null, "cancelledAt": null }
```

Stored for replay (same status and body): `201`, `400 alert_limit_reached`, `400 level_already_crossed`. Anything else leaves the key unused. Side effect of `201`: `alert.created` event.

## `GET /alerts`

`200 {"lastEventId":"k3j9x0aa-7","alerts":[Alert, …]}` — order `createdAt` desc, `id` desc. Not rate-limited.

## `DELETE /alerts/:id`

Order: 401 → 429 → 422 (id not UUID v4) → 404 `alert_not_found` (unknown or not owned) → 409 `alert_not_active` (triggered) → `200 Alert` (cancelled now, with `alert.cancelled` event; or already cancelled, no event).

## `POST /__test/ticks` (alerts API, manual mode only)

Body `{"symbol","price","ts"}` validated as a price tick. `204` when applied; `422 validation_failed` when the schema fails; `409 {"code":"stale_tick"}` when `ts` is not later than the symbol's last tick (the tick is dropped and logged as in FR-028). No identity, no rate limit. Absent (`404`) in random mode.

## Relay behaviour (FR-035, FR-036)

- Forwards method, body (raw, as received), `Content-Type`, `Idempotency-Key`, `Last-Event-ID`, `X-User-Id` (from cookie only). Does not forward cookies or other headers.
- Upstream status, `Content-Type`, `Retry-After` and body pass through unchanged.
- No upstream response headers within 5 s → `504 upstream_timeout`; connection refused / DNS / reset before headers → `502 upstream_unavailable`.
- Stream: body piped without buffering; the browser closing aborts the upstream request; the upstream ending ends the browser response.
