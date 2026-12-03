# 05: Leaderboard view over a fake transport

**What to build:** `<Leaderboard tournamentId currentUserId />` shows the top 20 from a snapshot and follows full-state updates from a transport: the current user's row is highlighted, their standing is pinned under the table when outside the top, PnL is shown with sign and colour, ▲ / ▼ mark rank movement, and stale or invalid messages change nothing. Built and tested against an injected fake transport only (contract `contracts/ws-feed.md`, `contracts/http-api.md`). Spec: US5 scenarios 1–7, FR-029 (component part), FR-030, FR-032 – FR-035; plan seams 12 – 17; research R12, R13.

**Blocked by:** None

**Status:** ready-for-agent

- [ ] Parser never throws and enforces every D26 rule with boundaries: `seq` −1 / unsafe, `entries` 100 vs 101, `rank` 0, `user_id` 65 chars or `<`, `pnl_pct` `"0.5"` / `"1e2"` / `"-0.50"` valid, `standing` null; unknown `type` ignored and logged.
- [ ] Sync reducer (pure): feed messages before the snapshot are buffered; after the snapshot only those with higher `seq` apply; later messages apply iff `seq` > last applied; a jump (12 → 15) applies; invalid message dropped, logged, state object unchanged.
- [ ] `rankMoves`: better → ▲, worse → ▼, same → none, new → ▲, also for the standing row; indicator kept until the next applied state.
- [ ] Hook calls `setState` once per applied message and never for stale/invalid ones (tested without rendering the table); unmount cleans up transport and timers.
- [ ] Table `aria-label="Leaderboard"`, columns Rank / User / PnL % / indicator, rows keyed by `user_id`; PnL `+0.49%` green, `-1.25%` red, `0.00%` neutral, never converted to `number`.
- [ ] Current user highlighted in the top; outside the top their standing row is pinned after a separator; `standing: null` → "You have not traded in this tournament yet"; no entries → "No participants yet".
- [ ] Status badge `role="status"` shows `connecting` / `syncing` / `live`; the table is dimmed when not live.
- [ ] `.ai/bin/task verify` → `VERIFY: PASS`.
