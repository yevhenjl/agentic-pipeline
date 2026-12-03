# WebSocket contract: leaderboard feed

`WS /tournaments/{id}/ws?user_id=<UserId>` (query optional; dev path through the Vite proxy: `/api/tournaments/{id}/ws`).

## Handshake

Refused before accept (HTTP 403, close 1008) when: `user_id` present and not `^[A-Za-z0-9_-]{1,64}$`; `{id}` malformed or unknown; the tournament already has 1000 open connections.

## Server → client

Immediately after accept:

```json
{ "type": "snapshot", "seq": 42, "entries": [ /* top 20 */ ], "standing": { "rank": 23, "user_id": "demo-user", "pnl_pct": "-0.50" } }
```

Then, on a 500 ms leaderboard tick, only if this connection's view (`entries` + `standing`) differs from the last one sent to it:

```json
{ "type": "update", "seq": 45, "entries": [ ... ], "standing": null }
```

- `seq` is the tournament version at send time; it never decreases for a connection and may skip values.
- Entry shape: `{rank, user_id, pnl_pct}` as in the REST contract; `standing` is `null` without `user_id` or for a non-participant.
- At most one message per 500 ms after the snapshot; trades and price ticks never trigger a send.
- A slow client holds at most one pending update; a newer one replaces it.

## Client → server

Not expected. Any message ≤ 4096 bytes is ignored and logged; a larger one closes the connection with code 1009.

## Client validation (D26)

`type ∈ {snapshot, update}` (other types ignored and logged); `seq` safe integer ≥ 0; `entries` array ≤ 100; `rank` safe integer ≥ 1; `user_id` `^[A-Za-z0-9_-]{1,64}$`; `pnl_pct` `^-?(0|[1-9][0-9]*)\.[0-9]{2}$`; `standing` entry or `null`. Invalid → dropped and logged, connection kept.
