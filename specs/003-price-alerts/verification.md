# Browser verification — T-004
Commit: 01bc713
Date: 2026-12-04 10:00
Browser: Claude in Chrome
App: http://127.0.0.1:3000/alerts, launched by .ai/bin/task serve --app alerts

Second recheck after the review fixes, now including 3a68014 (only the note wraps; cards below 900 px). Screenshots are in `.ai/run/verification/T-004/recheck2-*` (git-ignored); the first recheck (21e855d) covered QS2–QS5 and the toasts on 375 px, and nothing in those paths changed since. User `qs-rv1`, data seeded through `http://127.0.0.1:4000`. Widths other than the window's 1440 px are checked in same-origin iframes of `/alerts`. "Broken word" check: for every whitespace-delimited word in table cells (except Note), headers and buttons, a Range's client rects must lie on one line.

| Scenario | How provoked | Expected | Observed | Result | Evidence |
|---|---|---|---|---|---|
| T-004-QS17: create without a note | form: BTCUSDT ↑ `120000`, Note empty | one active row, no error, body without `note` | row `BTCUSDT ↑ 120000 (empty) active Cancel`; no error; body `{"symbol":"BTCUSDT","condition":"crossing_up","level":"120000"}` | ✅ | fetch log |
| T-004-QS18: page fits 375 px with data | SOLUSDT `123456789012.12345678` + 140-char note without spaces, BTCUSDT `110000.5` "take profit", a triggered BTCUSDT alert; 375 px | no horizontal scroll; key cells visible | `scrollWidth` 375; card layout; 0 broken words | ✅ | recheck2-375px-cards.png |
| T-004-QS19: medium and wide windows keep values whole | same data at 700, 901, 1280 and 1440 px | no horizontal scroll; short values and headers not broken inside a word; the note wraps | 700: cards, `scrollWidth` 700, 0 broken; 901: table, 901, 0 broken; 1280: table, 1280, 0 broken; 1440: table, 1440, 0 broken; the long note wraps inside its column | ✅ | recheck2-901px-table.png; JS check per width |
| T-004-QS16 step 1: desktop and 375 px fit; readable | 1440 px window and 375 px iframe | no horizontal scroll; readable | both fit; arrows and values readable; statuses differ by word and Cancel | ✅ | recheck2-375px-cards.png |
| T-004-QS16 step 2: dimmed while reconnecting | `stop-backend` | list dimmed but readable | `reconnecting` within 8 s of the stop command (the command itself takes time), table opacity 0.5, 4 rows readable | ✅ | JS `__st`, computed opacity |
| Recovery longer than the first retry | API down ≈ 34 s, then `start-backend` | `live` within 15 s; list equals the server | `live` as soon as the API answered (before the start command returned); opacity back to 1; list empty, matching the restarted in-memory API | ✅ | JS `__st` |

## Outside the scenarios
- The triggered row shows "Triggered at 01:11:00" while "Created" is 09:54:29: the injected test tick carried a ts earlier than the creation time. Test-data artefact of the manual tick endpoint, not a defect.
- After the API restart the indicator flickers `live → reconnecting → live` within 45 ms (resync on the first stream), not visible.
- Toasts are in the page flow above the form and push it down (checked in the first recheck; they never cover the submit button).
- Console: no errors or messages during the session after tracking started.

VERIFICATION: PASS
