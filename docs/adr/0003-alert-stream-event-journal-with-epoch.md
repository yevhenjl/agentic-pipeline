---
status: proposed
---

# Alert stream replays a per-user event journal with an epoch-scoped id

Every change to a user's alerts (`alert.created`, `alert.cancelled`, `alert.triggered`) is appended to that user's in-memory journal (last 200 events) and gets the SSE id `<epoch>-<seq>`: `epoch` is random per server process, `seq` counts per user from 1. `GET /alerts` returns `{lastEventId, alerts}` taken atomically. The client always connects with `Last-Event-ID` set to the last id it applied (the snapshot's `lastEventId` the first time), and the server replays the missing tail. When it cannot (id older than the journal, ahead of it, of another epoch, or malformed), it sends `resync` first and the client refetches the snapshot. This applies constitution IV (snapshot + ordered events, refetch on gap) to SSE. A snapshot is refetched only when needed, and missed triggers still reach the user as toasts. The epoch exists because the journal is in-memory: after a restart a bare counter restarts at 1, and a client holding `5` would silently skip the new process's events 1..5.

## Considered Options

- Refetch the snapshot on every reconnect and do not replay: missed `alert.triggered` events would be lost as notifications (no toast), and the task requires replay via `Last-Event-ID`.
- Bare per-user counter as id: wrong after a restart (see above).
- Global event counter shared by all users: ids leak other users' activity and cannot be checked per user.
- Native `EventSource` reconnect: fixed retry delay, no capped exponential backoff.

## Consequences

- `price` events carry no id and are never replayed.
- The client needs its own fetch-based SSE reader to send `Last-Event-ID` and back off.
- The journal bound (200) and the inactive-alert bound (100) are in-memory limits. With several instances the journal must move to shared storage (plan → "Scaling notes").
