# 06: Live connection with reconnect

**What to build:** The leaderboard in the running app talks to the real backend: it opens the feed, fetches the REST snapshot, goes live, and after any connection loss shows `reconnecting`, keeps the last state dimmed, reconnects with capped jittered backoff and resynchronises from a fresh snapshot. The app shows the `demo` leaderboard for `demo-user` next to the existing order-book demo. Prefactor first: the backoff function moves out of the order book into a shared module (separate `refactor(T-003)` commit, order-book tests stay green). Spec: US5 scenarios 8–12, US6 scenario 2, FR-029 (dev wiring), FR-031, FR-037; plan "Frontend flow"; quickstart; research R11, R12.

**Blocked by:** 04, 05

**Status:** ready-for-agent

- [ ] Backoff moved to the shared module in its own refactor commit; order book uses it; all existing tests green.
- [ ] On close or error: status `reconnecting`, last state visible and dimmed; delays with fixed random follow `min(10000, 500 × 2^attempt) × (0.8 + 0.4 × r)` (cap verified at 10000 × 1.2).
- [ ] On (re)connect: feed opened and buffered, snapshot fetched and applied, buffered newer messages applied; ▲ / ▼ after a reconnect compare with the last state before the disconnect.
- [ ] Backoff resets only after the connection stays open 5 s after a snapshot was applied (injected timer); a connection that dies right after each snapshot keeps growing delays; no inactivity watchdog.
- [ ] Failed or invalid snapshot fetch retried with the same backoff while the socket is open; stale responses of an older attempt are ignored.
- [ ] Real transport: REST `/api/tournaments/{id}/leaderboard?limit=20` with `X-User-Id`, WS `/api/tournaments/{id}/ws?user_id=…`; dev proxy forwards `/api` (HTTP and WS) to `localhost:8000` with the prefix stripped.
- [ ] `App` renders the leaderboard for `demo` / `demo-user` next to the order-book demo; App test updated, order-book tests unchanged.
- [ ] Manual quickstart run with `TOURNAMENT_SEED_DEMO=1`: live, ▲ / ▼ within ~10 s, reconnect after backend restart (reported, not automated).
- [ ] `.ai/bin/task verify` → `VERIFY: PASS`.
