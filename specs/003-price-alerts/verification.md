# Browser verification — T-004
Commit: 21e855d
Date: 2026-12-03 23:31
Browser: Claude in Chrome
App: http://127.0.0.1:3000/alerts, launched by .ai/bin/task serve --app alerts

Recheck after the review fixes (465b6d5, 473bda7, e01eef6, 32a2cfd). Screenshots are in `.ai/run/verification/T-004/recheck-*` (git-ignored). User `qs-rv1` (cookie kept from the first check), ticks and seed alerts through `http://127.0.0.1:4000`. Narrow widths are checked in a same-origin iframe of `/alerts` (375 px, 700 px), because the Chrome window cannot be narrower than 521 px.

| Scenario | How provoked | Expected | Observed | Result | Evidence |
|---|---|---|---|---|---|
| T-004-QS17: create without a note | form: BTCUSDT ↑ `100000`, Note empty | one active row, no error, body without `note` | row `BTCUSDT ↑ 100000 (empty) active Cancel`; no error; body `{"symbol":"BTCUSDT","condition":"crossing_up","level":"100000"}` | ✅ | recheck-qs17-qs3.jpg; fetch log |
| T-004-QS3 / QS17 step 2: rejected create, empty note | form: level `90000`, Note empty | one error line for an already crossed level, no field error, values kept | "Level is already crossed at the current price" above the form; no Note error; level `90000` kept; no new row | ✅ | recheck-qs17-qs3.jpg |
| T-004-QS2: create from the form | level `110000.50`, note `  take profit  ` | one row `110000.5` "take profit", form cleared | body has `"note":"take profit"`; one row `110000.5 take profit active`; both fields cleared | ✅ | JS rows |
| T-004-QS4: trigger with a toast | tick BTCUSDT `100000.12` | row triggered at 100000.12; toast; gone after 8 s | row `triggered 100000.12 23:23:00`; toast "BTCUSDT ↑ 100000 — triggered at 100000.12" (no note, as created); removed after 8.0 s | ✅ | MutationObserver 39808 → 47806 ms |
| T-004-QS5: cancel | Cancel on `110000.5` | `cancelled`, no dialog | `cancelled`, no Cancel button, no dialog | ✅ | JS rows |
| T-004-QS18: page fits 375 px with data | 4 alerts incl. SOLUSDT `123456789012.12345678` with a 140-char note without spaces, a long worded note, cancelled and triggered rows; 375 px | `scrollWidth <= innerWidth`; symbol, level, status, Cancel visible | `scrollWidth` 375; rows are labelled cards; long note wraps inside the card; both Cancel buttons inside the viewport | ✅ | recheck-qs18-375-cards.jpg |
| T-004-QS16 step 1: desktop and 375 px fit; ↑/↓ readable; statuses distinguishable | 1440 px window and 375 px iframe | no horizontal scroll; readable | 1440 px: `scrollWidth` 1440; 375 px: 375; arrows readable; statuses differ by word and Cancel button | ✅ | recheck-qs18-375-cards.jpg |
| T-004-QS16 step 2: dimmed while reconnecting; toasts do not cover submit on 375 px | `stop-backend` with the 375 px iframe; later 5 triggers at once | list dimmed but readable; submit not covered | `reconnecting`, table opacity 0.5, cards readable, Cancel disabled; with 3 toasts + "+2 more" the toasts do not overlap "Create alert" (`elementFromPoint` = the button) | ✅ | recheck-375-reconnecting.png, recheck-375-toasts.png |
| Recovery longer than the first retry | `stop-backend` ≈ 34 s, then `start-backend` | `live` within 15 s; list equals the server | `live` ≈ 3.6 s after the start; list "No alerts yet" (in-memory API restarted) | ✅ | iframe status log |

## Outside the scenarios
- At widths above the 640 px breakpoint (700 px, and at 1440 px when a long unbroken note squeezes the columns) `overflow-wrap:anywhere` on table cells breaks short values inside words: symbol "ET/HU/SD/T", price "1000/00.1/2", time "23:/22:/52", headers "Creat/ed", the Cancel button "Can/cel". No horizontal scroll, but prices and times are hard to read. Regression from 32a2cfd; no scenario covers 641–1000 px. Evidence: recheck-700px-broken-words.png.
- Toasts are rendered in the page flow above the form, so 3 toasts push the form down by about five lines on 375 px (they do not cover it).
- After the API restart the indicator flickers `live → reconnecting → live` within 30 ms (resync on the first stream), not visible.
- Console: no messages on page load and none during the checks after tracking started.

VERIFICATION: PASS
