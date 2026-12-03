# Browser verification — T-003
Commit: 2fbcfaf
Date: 2026-12-03 13:04
Browser: Claude in Chrome
App: http://127.0.0.1:5173/, launched by .ai/bin/task serve

Recheck after review fixes (snapshot timeout 6baef18, leaderboard width f8c57d4) and spec amendment 054fa09.

| Scenario | How provoked | Expected | Observed | Result | Evidence |
|---|---|---|---|---|---|
| T-003-QS1: First load reaches live | Open app (seeded demo, `demo-user`) | status → `live`; 20 rows; PnL `+x.xx%` / `-x.xx%` / `0.00%` | `LIVE` within ~0.1 s of check; 20 top rows (+ separator + pinned row); every PnL matches the format | ✅ | JS: `pnlBad` only the empty separator row |
| T-003-QS2: Live data moves | Keep page open 8 s | some PnL changes; ▲/▼ appear | 17 of 20 rows changed; 37 ▲/▼ mutation events | ✅ | JS MutationObserver count |
| T-003-QS3: Highlighted or pinned, never both | Seeded start; then backend restart (new random draw) | `demo-user` highlighted in top 20 or pinned with rank > 20; never both | Run 1: pinned under separator, `23 demo-user -0.50%`, `tr.current` in `tbody.lb-pinned`, one occurrence. Run 2 (after restart): 20 rows, no pinned block | ✅ | JS row dump; `.ai/run/verify/recheck-qs4-reconnecting.jpg` (pinned `21 demo-user`) |
| T-003-QS4: Recovery after outage longer than first retry | `serve stop-backend` 13:01:32, down ~21 s, `serve start-backend` 13:01:53 | `reconnecting`, last table visible + dimmed; `live` within 12 s, not dimmed, fresh data | `RECONNECTING` + `.dimmed`, 22 rows kept; `LIVE` at 13:01:55 (2 s after start), not dimmed, new leaders | ✅ | `.ai/run/verify/recheck-qs4-reconnecting.jpg`; JS state log |
| T-003-QS5: Empty tournament [manual] | `SERVE_APP_ENV='' .ai/bin/task serve restart-backend` (no seeding), reload | "No participants yet", "You have not traded in this tournament yet"; `live`; no console errors | Both texts, `LIVE`, 0 console errors | ✅ | JS page text; console: 0 errors |
| T-003-QS6: Narrow window and clean console [manual] | App in a 375 px iframe (Chrome window min is 500 px); console read from reload through QS4, QS5, QS7 | readable, no overlapping columns, status visible; no console errors except expected failed requests | section 359 px, `scrollWidth 375 = innerWidth 375`; columns at 8/84/225/327 px, no overlap; status badge right edge 367 px, full "LIVE"; ▲/▼ cells ≤ 367 px. Console: 0 errors, including the outage | ✅ | JS layout measurement (screenshot tool lost connection at this step) |
| T-003-QS7: First trade on an empty tournament | On the empty backend: `POST /tournaments/demo/trades` as `demo-user` (201) | within 2 s, no reload: `1 demo-user` highlighted; empty texts gone | `1 demo-user 0.00%`, `aria-current=true`; empty texts gone; no reload | ✅ | JS page text |
| T-003-QS8: No horizontal scroll at 375 px | as QS6 | `scrollWidth ≤ innerWidth`; badge and ▲/▼ inside viewport | as QS6 | ✅ | JS layout measurement |

## Outside the scenarios
- Snapshot timeout (FR-031 amended): not provokable through `serve` (would need a hanging HTTP backend with a live WS); covered by unit tests in `frontend/src/leaderboard/useLeaderboard.test.tsx` (e610250), green in verify.
- The leaderboard still has no visible heading; its badge sits under the order book. UX note, no scenario asks for a heading (left open in the review, not chosen for fixing).
- Console: only Vite / React DevTools debug and info messages; no errors or warnings.

VERIFICATION: PASS
