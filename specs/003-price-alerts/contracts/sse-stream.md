# Contract: Alert stream (`GET /alerts/stream`)

Server-sent events over `fetch` (the page uses its own reader, FR-039). Relayed unchanged at `/api/alerts/stream`.

## Request

Headers: `X-User-Id` (from relay), optional `Last-Event-ID: <epoch>-<seq>`.

Refusals before any stream byte: `401 unauthenticated`; `429 too_many_streams` when the user already has 5 open streams.

## Response

`200`, `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`.

Frames (UTF-8, `\n` line ends):

```text
id: k3j9x0aa-8
event: alert.triggered
data: {"id":"3b1f…","symbol":"BTCUSDT",…,"status":"triggered","triggeredPrice":"100000.12",…}

event: price
data: {"symbol":"BTCUSDT","price":"97012.5","ts":"2026-12-03T10:00:00.120Z"}

event: resync

: hb
```

- `alert.created` / `alert.cancelled` / `alert.triggered`: `id` + one `data` line with the full Alert.
- `price`: no `id`; `price` is the tick string unchanged.
- `resync`: `event` line only (no `id`, no `data`).
- Heartbeat: comment `: hb` every 10 s.

## Start of a stream (FR-032)

Let the user's journal hold `seq` values `first..last` (empty: `first = last + 1`, `last = nextSeq − 1`) under the current `epoch`.

| `Last-Event-ID` | First output |
|---|---|
| absent | nothing; live events only |
| malformed (regex fails) | `resync` |
| other epoch | `resync` |
| same epoch, `seq > last` | `resync` |
| same epoch, `seq = 0` and the journal still starts at 1 (no event evicted yet, incl. empty journal) | replay all kept events |
| same epoch, `first ≤ seq ≤ last` | replay events with `seq` > given (none when `seq = last`) |
| same epoch, `seq < first` (older than the journal; includes `0` after an eviction) | `resync` |

After the first output: live alert events of this user as they happen, and prices.

## Prices (FR-033)

One hub timer every 500 ms: for each connection and each of BTCUSDT, ETHUSDT, SOLUSDT, if the latest price differs from the last price sent on that connection, send `price`. A new connection gets all three on the first timer run.

## Limits (FR-034)

- ≤ 5 concurrent streams per user.
- A connection whose unsent data exceeds 1 MiB is closed by the server.
- On shutdown: every stream is ended, timers stop.

## Client rules (FR-038 – FR-041)

- Connect with `Last-Event-ID` = last applied id (snapshot's `lastEventId` the first time).
- Same epoch, `seq ≤ lastApplied.seq` → ignore. Another epoch without a preceding `resync` → gap → refetch snapshot.
- `resync` → refetch `GET /api/alerts`, replace the list, continue with its `lastEventId` (the open stream continues; the next reconnect uses the new id).
- Unknown `event` → ignore + log. Invalid `price` data → drop. Invalid alert data → gap.
- No byte (including heartbeats) for 30 s → close and reconnect.
- Reconnect delay `min(10000, 500 × 2^attempt) × (0.8 + 0.4 × random())` ms; `attempt` resets to 0 only after a stream stayed open ≥ 5 s.
