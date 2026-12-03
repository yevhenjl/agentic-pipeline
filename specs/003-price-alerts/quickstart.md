# Quickstart: Price Alerts

The contract for checking the running app. `.ai/bin/task e2e` runs one Playwright test per non-`[manual]` scenario (tests in `e2e/tests/alerts/`, scenario ID in the title); `/task-review` checks every scenario in a browser and writes `verification.md`.

## Prerequisites and launch

- Bun ≥ 1.4, Node ≥ 24. Install: `cd src && bun install`.
- Launch through the pipeline only: `.ai/bin/task serve --app alerts` (recipe `.ai/serve.d/alerts.env`, see plan → W1). It starts the alerts API (`ALERTS_PRICE_MODE=manual`, `127.0.0.1:4000`) as the backend and the web app (`next build && next start`, `127.0.0.1:3000`) as the frontend, and prints `APP_URL` (`http://127.0.0.1:3000/alerts`) and `API_URL` (`http://127.0.0.1:4000`).
- Control: `.ai/bin/task serve --app alerts stop-backend | start-backend | restart-backend | stop`.
- Random prices for a manual look: `SERVE_APP_ENV='ALERTS_PRICE_MODE=random' .ai/bin/task serve --app alerts restart-backend`.

Helpers used below (`$API` = `API_URL`, `$U` = a fresh user id per scenario, e.g. `qs-<random>`):

```bash
# create an alert directly on the alerts API (arranging state; the browser never does this)
curl -s -X POST "$API/alerts" -H "X-User-Id: $U" -H "Idempotency-Key: k-$RANDOM$RANDOM" \
  -H 'Content-Type: application/json' -d '{"symbol":"BTCUSDT","condition":"crossing_up","level":"100000"}'
# inject a price tick (manual mode only); ts must increase per symbol
curl -s -X POST "$API/__test/ticks" -H 'Content-Type: application/json' \
  -d "{\"symbol\":\"BTCUSDT\",\"price\":\"100000.12\",\"ts\":\"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\"}"
```

Signing in = opening `/alerts`, typing `$U` into "Sign in as" and submitting (e2e may set the `uid` cookie directly for speed, except in QS1).

UI landmarks used by the tests (plan → "UI contract"): connection indicator `role="status"` named "Connection"; table "Alerts"; form "New alert"; "Current price"; notifications region "Notifications" with one `role="alert"` per toast.

## Scenarios

### T-004-QS1: First visit, sign-in and the empty state

1. With no cookie open `/alerts`. **See**: the "Sign in as" form only.
2. Submit `a b`. **See**: a field error; still the form; no `uid` cookie.
3. Submit `$U`. **See** within 3 s: "No alerts yet", indicator `live`, "Current price" for BTCUSDT `97000` (≤ 1 s after `live`); no console errors.

### T-004-QS2: Create an alert from the form

1. Signed in, empty list. Submit with an empty level. **See**: a field error next to Level; no `POST /api/alerts` request was sent.
2. Fill BTCUSDT, crossing up, level `100000.50`, note `  take profit  `, submit. **See** within 2 s: exactly one row BTCUSDT ↑ `100000.5` "take profit" `active` with a Cancel button; the form is cleared; the row is still single after 2 s more (no duplicate from `alert.created`).

### T-004-QS3: Rejected create shows one error line

1. Signed in. Submit BTCUSDT, crossing up, level `90000` (price is 97000). **See** within 2 s: one error line above the form saying the level is already crossed; no new row; field values kept.

### T-004-QS4: Alert triggers live with a toast

1. Signed in; create BTCUSDT crossing up `100000` with note `tp` via the form; indicator `live`.
2. Inject tick BTCUSDT `99999.99`. **See**: nothing changes.
3. Inject tick BTCUSDT `100000.12`. **See** within 1 s: the row is `triggered` with triggered price `100000.12` and a time; no Cancel button; a toast "BTCUSDT ↑ 100000 — triggered at 100000.12" with "tp".
4. **See**: the toast disappears 8 s (±1 s) after it appeared.

### T-004-QS5: Cancel an active alert

1. Signed in with one active alert (created via API before opening the page). Click Cancel. **See** within 2 s: status `cancelled`, no Cancel button, no confirmation dialog.

### T-004-QS6: Two tabs stay in sync

1. Open `/alerts` as `$U` in tabs A and B; both `live`.
2. Create an alert in A. **See** in B within 1 s: the same row.
3. Cancel it in B. **See** in A within 1 s: status `cancelled`.

### T-004-QS7: The first list is rendered by the server

1. Create two alerts for `$U` via API (levels `100000`, then `110000`).
2. Load `/alerts` with cookie `uid=$U` and JavaScript disabled. **See**: the HTML shows both rows, `110000` above `100000`.

### T-004-QS8: Alerts API down when the page loads, then back

1. `stop-backend`. Open `/alerts` as `$U`. **See** within 7 s: banner "Could not load alerts", indicator `reconnecting`, the list area empty.
2. Wait 3 s (the first retries fail too). `start-backend`; then create one alert for `$U` via API. **See** within 15 s of the start: indicator `live`, banner gone, the created row present.

### T-004-QS9: Trigger missed during a stream outage is replayed

1. Create BTCUSDT crossing up `100000` for `$U` via API.
2. Block the page's stream requests (`/api/alerts/stream` aborted). Open `/alerts` as `$U`. **See**: the row `active` (server-rendered), indicator not `live`.
3. Wait 2 s (at least two stream attempts failed). Inject tick BTCUSDT `100000.12`. **See**: nothing changes on the page.
4. Unblock the stream. **See** within 3 s: indicator `live`, the row `triggered` at `100000.12`, a toast for it. Reload the page: the same row state (list equals the server).

### T-004-QS10: Alerts API restart forces a resync

1. Signed in as `$U` with one active alert; indicator `live`.
2. `stop-backend`. **See** within 2 s: indicator `reconnecting`; the list still visible, dimmed.
3. Wait 4 s; `start-backend`. **See** within 15 s: indicator `live`; the list equals the server's (empty after the restart: "No alerts yet"); no console errors other than the browser's own "Failed to load resource … 502/504" lines for `/api/alerts*` requests made while the API was down (the relay answers 502/504 by contract, FR-035; any other console error, including uncaught page errors, fails the scenario).

### T-004-QS11: Reconnect backs off and recovers after repeated failures

1. Signed in, `live`. `stop-backend` and record the times of `/api/alerts/stream` requests for 9 s.
2. **See**: 3 to 5 attempts; each gap between attempts is longer than the previous one; no gap above 12 s.
3. `start-backend`. **See**: indicator `live` within 15 s of the start.

### T-004-QS12: Prices move in random mode, throttled

1. `SERVE_APP_ENV='ALERTS_PRICE_MODE=random'` `restart-backend`. Open `/alerts` as `$U`.
2. **See**: "Current price" for BTCUSDT changes within 3 s; over 5 s it changes at most 11 times; every shown value matches `^\d+(\.\d{1,2})?$`.
3. **See**: `POST {API}/__test/ticks` answers 404 in this mode.

### T-004-QS13: Notes are shown as text

1. Create an alert for `$U` via API with note `<img src=x onerror="window.__xss=1">` and level `100000`.
2. Open `/alerts`. **See**: the note text literally in the row. Inject tick `100000.12`. **See**: the toast shows the same literal text; `window.__xss` is undefined; no console errors.

### T-004-QS14: Many triggers at once collapse into "+N more"

1. Create five BTCUSDT crossing-up alerts via API at `97100`, `97200`, `97300`, `97400`, `97500`. Open `/alerts`, `live`.
2. Inject tick BTCUSDT `97600`. **See** within 1 s: all five rows `triggered`; exactly 3 toasts and "+2 more".
3. **See**: each toast stays 8 s from the moment it becomes visible, so after the first three expire (≈ 8 s) the two queued ones are shown and "+N more" is gone; within 18 s of the tick no toasts remain.

### T-004-QS15: Identity cannot be chosen by the browser

1. Open `/alerts` with cookie `uid=bad value!`. **See**: the "Sign in as" form; the response deletes the `uid` cookie.
2. As `$U` (cookie), send `POST /api/alerts` from the page context with an extra header `X-User-Id: someone-else`. **See**: `201`; the alert appears in `$U`'s list; `GET {API}/alerts` as `someone-else` returns no alerts.
3. **See**: `POST /api/__test/ticks` and `GET /api/alerts/../__test/ticks` on the web origin answer 404.

### T-004-QS17: Create an alert without a note

1. Signed in, empty list. Fill BTCUSDT, crossing up, level `100000`, leave Note empty, submit. **See** within 2 s: one row BTCUSDT ↑ `100000` `active` with an empty note; no error on the page; the `POST /api/alerts` request body has no `note` field.
2. Submit BTCUSDT, crossing up, level `90000`, Note empty. **See**: the one error line for an already crossed level (as in QS3), no field error under Note.

### T-004-QS18: The page fits 375 px with data

1. Create via API for `$U`: SOLUSDT crossing up `123456789012.12345678` with a 140-character note, BTCUSDT crossing up `100000.5` with note `take profit`, and one triggered alert (crossing up `100000`, then tick `100000.12`).
2. Open `/alerts` at a 375 px wide viewport. **See**: `document.documentElement.scrollWidth <= window.innerWidth`; every row's symbol, level, status and the Cancel button are visible without scrolling sideways.

### T-004-QS19: Medium and wide windows keep values whole

1. Same data as QS18. Open `/alerts` at 700 px and at 1280 px wide viewports.
2. **See** at both widths: no horizontal scrolling; in every row the symbol, level, status, created time, triggered price, triggered time and the Cancel button each occupy a single line (not broken inside a word), and each column header is not broken inside a word; the long note wraps.

### T-004-QS16: Look and feel [manual]

1. Desktop and 375 px wide: the form, current price, indicator and list fit without horizontal scrolling; ↑/↓ readable; triggered rows distinguishable from active and cancelled.
2. While `reconnecting` the list is visibly dimmed but readable; toasts do not cover the form's submit button on 375 px.
