# Browser verification — T-003
Commit: 74b53cb
Date: 2026-12-03 12:38
Browser: Claude in Chrome
App: http://127.0.0.1:5173/, launched by .ai/bin/task serve

| Scenario | How provoked | Expected | Observed | Result | Evidence |
|---|---|---|---|---|---|
| T-003-QS1: First load reaches live | Open app (seeded demo, `demo-user`) | status → `live`; table "Leaderboard" 20 rows; PnL `+x.xx%` / `-x.xx%` / `0.00%` | `live`; 20 rows; all 20 PnL match the format (JS regex check). `connecting`/`syncing` too fast to catch by hand; covered by e2e QS1 | ✅ | `.ai/run/verify/qs1-live.jpg`; JS: `pnlBad: []` |
| T-003-QS2: Live data moves | Keep page open 8–10 s | some PnL changes; ▲/▼ appear | 17 of 20 rows changed in 8 s; ▲/▼ (`role=img`, `aria-label="moved up/down"`) appeared at 0.8 s, 3.3 s, 3.8 s and then disappear again | ✅ | JS MutationObserver log |
| T-003-QS3: Highlighted or pinned, never both | Seeded start; then backend restart (new seed) | `demo-user` highlighted in top 20, or pinned under separator with rank > 20; never both | Run 1: rank 18–19 in table, `tr.current[aria-current=true]`, not pinned. Run 2 (after restart): top 20 without it, `tbody.lb-pinned` separator + `23 demo-user -0.50%` highlighted; `demo-user` appears once | ✅ | `.ai/run/verify/qs4-recovered.jpg` (table); JS tbody dump |
| T-003-QS4: Recovery after outage longer than first retry | `serve stop-backend` at 12:35:41, down ~18 s, `serve start-backend` at 12:35:59 | `reconnecting`, last table visible + dimmed; `live` within 12 s, not dimmed, fresh data | `RECONNECTING`, 20 rows kept, `.dimmed` (opacity .5); `LIVE` ≈1 s after backend up, not dimmed, new data (new seed leaders) | ✅ | `.ai/run/verify/qs4-reconnecting.jpg`, `.ai/run/verify/qs4-recovered.jpg`; JS state log |
| T-003-QS5: Empty tournament [manual] | Backend started by hand without `TOURNAMENT_SEED_DEMO`; page loaded while backend was down | "No participants yet", "You have not traded in this tournament yet"; `live`; no console errors | Both texts shown, `LIVE`, no console errors (also none while backend was down at load) | ✅ | `.ai/run/verify/qs5-empty.jpg`; console: 0 errors |
| T-003-QS6: Narrow window (~375 px) and clean console [manual] | App in a 375 px iframe (Chrome window can't go below 500 px); console read across QS4/QS5 | readable, no overlapping columns, status visible; no console errors except expected failed requests | Columns don't overlap, but `.lb { width: 24rem }` (384 px, `frontend/src/leaderboard/Leaderboard.css:2`) is wider than the 359 px content box: page scrolls horizontally by 17 px, status badge clipped to "LIV", ▲/▼ column (352–392 px) partly off-screen. Console: 0 errors | ❌ | `.ai/run/verify/qs6-375px.png`; JS: `scrollWidth 392 > innerWidth 375` |

## Outside the scenarios
- Empty → first participant: a `demo-user` trade via `POST /tournaments/demo/trades` (201) made row `1 demo-user -0.01%` appear highlighted within 3 s, empty texts gone.
- During recovery `syncing` was not seen at 100 ms sampling (snapshot answered quickly); not a defect.
- The leaderboard has no visible heading: its `LIVE` badge sits right under the order book's last row, and is easily read as belonging to the order book (which has its own badge). UX note, not in any scenario.
- At 500 px width layout is fine (section 384 px fits).
- Console: only Vite/React DevTools debug/info messages; no errors or warnings in the whole session after tracking started.

VERIFICATION: FAIL
