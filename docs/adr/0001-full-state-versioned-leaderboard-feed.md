# Leaderboard feed sends full versioned state, not deltas

The tournament leaderboard is recomputed only on a fixed 500 ms tick per tournament, and each recompute that changes the displayed ranking gets the next version number (`seq`). REST snapshots and every WebSocket message carry the full state for that client (the top plus the user's own standing) at a version. The client applies any message with a higher `seq` and ignores older ones; skipped versions are harmless, so there is no gap-triggered resync. This deliberately departs from the letter of constitution IV ("snapshot + deltas, resync on gap") and keeps its intent (ordering, snapshot refetch on reconnect). A top of 20 rows is cheaper than any delta format. A per-tournament `seq` with deltas cannot survive personalised messages: a client whose standing did not change would see false gaps. The same applies to a send queue that keeps only the newest message.

## Considered Options

- Deltas with a per-tournament `seq` and gap resync: false gaps from personalised standing and from dropping stale queued messages.
- Per-connection `seq`: cannot be aligned with a REST snapshot.
- Computing the leaderboard on each REST request: the snapshot would not match the `seq` it carries.

## Consequences

- An accepted trade or a new participant shows up on the leaderboard up to 500 ms later.
- Message size grows with the top size (bounded by `limit` ≤ 100), not with the change rate.
