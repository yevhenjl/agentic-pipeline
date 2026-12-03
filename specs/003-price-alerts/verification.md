# Browser verification — T-004
Commit: c99cb6e
Date: 2026-12-03 21:48
Browser: Claude in Chrome
App: http://127.0.0.1:3000/alerts, launched by .ai/bin/task serve --app alerts

Screenshots are in `.ai/run/verification/T-004/` (git-ignored). User `qs-rv1`, ticks and seed alerts through `http://127.0.0.1:4000`.

| Scenario | How provoked | Expected | Observed | Result | Evidence |
|---|---|---|---|---|---|
| T-004-QS1: first visit, sign-in, empty state | fresh browser, `/alerts`; submit `a b`; submit `qs-rv1` | form only; field error; then "No alerts yet", `live`, price 97000 | form only; error "Use 1 to 64 letters, digits, "_" or "-"" and still the form; then "No alerts yet", `live`, 97000 within 3 s | ✅ | qs1-signed-in-empty.jpg |
| T-004-QS2: create from the form | empty level → submit; then BTCUSDT ↑ `100000.50`, note `  take profit  ` | field error, no POST; one row `100000.5` "take profit" active, form cleared, no duplicate | field error under Level, 0 non-GET fetches; one row `BTCUSDT ↑ 100000.5 take profit active Cancel`, both fields cleared, still one row after 4 s | ✅ | JS: `__posts=[]`, then `["/api/alerts"]` |
| T-004-QS2 (variant): create with an empty note | BTCUSDT ↑ level `105000`, note left empty | alert created (note optional, FR-011) | no alert; error under Note "Invalid input: expected string, received null"; the web sends `"note":null`, the API answers 422 | ❌ | qs2-empty-note-422.jpg; `curl POST /alerts … "note":null` → 422 `validation_failed` |
| T-004-QS3: rejected create shows one error line | BTCUSDT ↑ level `90000`, note empty | one line "level already crossed"; values kept | the 422 from the variant above instead of `level_already_crossed`; with a note the API returns 400 `level_already_crossed` (curl) — the form message for it was not reached with an empty note | ❌ | same screenshot; curl without `note` → 400 `level_already_crossed` |
| T-004-QS4: alert triggers live with a toast | form: BTCUSDT ↑ `100000`, note `tp`; ticks `99999.99`, then `100000.12` | nothing on the first; row triggered at 100000.12 + toast with "tp"; toast gone after 8 s ±1 | first tick: no change; second: row `triggered 100000.12 21:46:31`, no Cancel, toast "BTCUSDT ↑ 100000 — triggered at 100000.12 tp"; toast removed after 8.0 s | ✅ | qs4-triggered-toast.jpg; MutationObserver log 144659 → 152659 ms |
| T-004-QS5: cancel an active alert | click Cancel on `100000.5` | `cancelled` within 2 s, no dialog | `cancelled`, no Cancel button, no dialog | ✅ | JS rows |
| T-004-QS16 step 1: desktop and 375 px fit without horizontal scroll | 1440 px window; 375 px iframe of `/alerts` and the narrowest Chrome window (521 px) with 3 alerts | no horizontal scroll | desktop fits; 521 px: `scrollWidth` 591 (table 575 px); 375 px: `scrollWidth` 704 (table 688 px), columns cut off, a long note wraps one letter per line | ❌ | qs16-521px-overflow.jpg, qs16-375px-overflow.jpg |
| T-004-QS16 step 1: ↑/↓ readable; triggered rows distinguishable | look at rows of each status | readable arrows; triggered distinguishable from active and cancelled | arrows readable; statuses differ only by the status word and the Cancel button (same colour, weight and background for all rows) | ✅ (weak) | JS computed styles |
| T-004-QS16 step 2: dimmed while reconnecting; toasts do not cover submit on 375 px | `stop-backend` | list dimmed but readable; submit not covered | `reconnecting` within 2 s, table opacity 0.5, readable, Cancel disabled; toasts are rendered in the page flow above the form, so they never cover the button (they push the form down instead) | ✅ | qs16-reconnecting-dimmed.jpg |
| Recovery longer than the first retry (QS10/QS11 in the browser) | `stop-backend` for ≈ 33 s, then `start-backend` | backoff grows; `live` within 15 s; list equals the server | stream attempts after the stop at +0.5, +1.6, +3.4, +8.2, +16.6, +27.3 s (gaps 1.2 → 1.8 → 4.8 → 8.4 → 10.7 s); `live` ≈ 5 s after the start; the list became "No alerts yet" (in-memory API restarted) | ✅ | JS `__stLog`, resource timings |

## Outside the scenarios
- After the restart the indicator flickered `live → reconnecting → live` within 30 ms (resync on the first stream). Not visible to the eye; no action.
- The page has no styling: browser default fonts, labels glued to inputs ("LevelNote"), and "Current price" has no visible label (only the number next to the Symbol select). Nothing in the spec asks for more; noted for the look-and-feel discussion.
- After a failed sign-in (`a b`) the field is cleared, so the user cannot fix a typo. QS1 does not require keeping the value.
- The level error text says "Must be a decimal string with up to 12 integer and 8 fractional digits": developer wording shown to the user.
- A toast appearing pushes the form and list down by one line (layout shift) while a user may be about to click.
- Console: no errors on page load and after recovery (tracking started after the first load; the outage period was covered by the automated QS10).
- The connection to the Chrome extension dropped twice in the session; the run was continued in a second browser connected to the same machine.

VERIFICATION: FAIL
