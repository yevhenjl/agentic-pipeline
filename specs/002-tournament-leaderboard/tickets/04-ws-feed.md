# 04: Real-time leaderboard feed

**What to build:** A client connects to `WS /tournaments/{id}/ws?user_id=…`, immediately gets a snapshot of the top 20 and its standing, and afterwards gets a full-state `update` only on a 500 ms tick where its own view changed. Slow clients never accumulate a backlog, and abusive connections or messages are refused. Spec: US4, FR-023 – FR-027; ADR-0001; plan seam 8 and the "Leaderboard and feed flow"; contract `contracts/ws-feed.md`; research R7 – R9; threat model T19 – T22.

**Blocked by:** 03

**Status:** ready-for-agent

- [ ] Handshake refused before accept (HTTP 403) for malformed `user_id`, malformed or unknown tournament, and the 1001st open connection; closing one frees a slot (check-and-reserve without `await`).
- [ ] On connect: `{"type":"snapshot", seq, entries: top 20, standing}` from the cache, without waiting for a tick; `standing` null without `user_id`.
- [ ] On a tick: `{"type":"update", …}` with the current tournament `seq` only for connections whose view (top 20 + standing) changed; unchanged view → nothing; trades and price ticks between ticks → nothing (tested with fake connections, not by waiting on a socket).
- [ ] Per-connection slot of size 1: a newer update replaces an unsent older one.
- [ ] Client messages ignored and logged; > 4096 bytes → close 1009 (4096 ignored, 4097 closes).
- [ ] Disconnect cancels the sender and releases the slot; lifespan shutdown stops the feed cleanly.
- [ ] End-to-end WS test through the test client (snapshot on connect, an update after a tick that changes the view).
- [ ] `.ai/bin/task verify` → `VERIFY: PASS`.
