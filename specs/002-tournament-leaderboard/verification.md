# Browser verification — T-003
Commit: 619903f
Date: 2026-12-03 13:52
Browser: Claude in Chrome
App: http://127.0.0.1:5173/, launched by .ai/bin/task serve

Recheck after the retro: since the previous check (2fbcfaf) code changed only in `backend/pyproject.toml` and `backend/uv.lock` (pytest-timeout, b8934c5); the app itself is unchanged.

| Scenario | How provoked | Expected | Observed | Result | Evidence |
|---|---|---|---|---|---|
| T-003-QS1: First load reaches live | Open app (seeded demo, `demo-user`) | status → `live`; 20 rows; PnL `+x.xx%` / `-x.xx%` / `0.00%` | `LIVE` on first check; 20 rows; every PnL matches the format | ✅ | JS: `topRows 20`, `pnlBad []` |
| T-003-QS2: Live data moves | Keep page open 8 s | some PnL changes; ▲/▼ appear | 18 of 20 rows changed; 8 ▲/▼ mutation events | ✅ | JS MutationObserver count |
| T-003-QS3: Highlighted or pinned, never both | Seeded start | `demo-user` highlighted in top 20 or pinned with rank > 20; never both | `17 demo-user -0.50%` highlighted inside the top 20, no pinned block, one occurrence (pinned branch seen in the 13:04 check) | ✅ | JS row dump |
| T-003-QS4: Recovery after outage longer than first retry | `serve stop-backend` 13:49:56, down 18 s, `serve start-backend` 13:50:14 | `reconnecting`, last table visible + dimmed; `live` within 12 s, not dimmed, fresh data | `RECONNECTING` + dimmed at 13:49:56, 20 rows kept; `LIVE` at 13:50:15, not dimmed, new leaders | ✅ | JS state log |
| T-003-QS5: Empty tournament [manual] | `SERVE_APP_ENV='' .ai/bin/task serve restart-backend`, reload | "No participants yet", "You have not traded in this tournament yet"; `live`; no console errors | Both texts, `LIVE`, 0 console errors | ✅ | JS page text; console |
| T-003-QS6: Narrow window and clean console [manual] | App in a 375 px iframe (Chrome window min is 500 px); console read from load through QS4, QS5, QS7 | readable, no overlapping columns, status visible; no console errors except expected failed requests | section 359 px, `scrollWidth 375 = innerWidth 375`; columns at 8/84/225/327 px; status "LIVE" ends at 367 px; ▲/▼ ≤ 367 px. Console: 0 errors, including the outage | ✅ | JS layout measurement |
| T-003-QS7: First trade on an empty tournament | On the empty backend: `POST /tournaments/demo/trades` as `demo-user` (201) | within 2 s, no reload: `1 demo-user` highlighted; empty texts gone | `1 demo-user +0.01%`, `aria-current=true`; empty texts gone | ✅ | JS page text |
| T-003-QS8: No horizontal scroll at 375 px | as QS6 | `scrollWidth ≤ innerWidth`; badge and ▲/▼ inside viewport | as QS6 | ✅ | JS layout measurement |

## Outside the scenarios
- Snapshot timeout (FR-031 amended) is not provokable through `serve`; covered by unit tests (e610250), green in verify.
- The leaderboard has no visible heading; its badge sits under the order book. UX note, not chosen for fixing.
- Console: only Vite / React DevTools debug and info messages; no errors or warnings.

VERIFICATION: PASS
