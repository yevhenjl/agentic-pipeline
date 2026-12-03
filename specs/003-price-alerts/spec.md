# Feature Specification: Price Alerts

**Feature Branch**: `T-004-price-alerts`

**Created**: 2026-12-03

**Status**: Draft

**Input**: User description: "Specify the feature described in `.ai/tasks/T-004-price-alerts.md`, honouring all decisions in `.ai/tasks/T-004.decisions.md`."

Decision IDs in brackets (e.g. [D9]) refer to `.ai/tasks/T-004.decisions.md`. Terms follow `GLOSSARY.md`, section "Price alerts" (price tick, alert, level, condition, active / triggered / cancelled alert, triggered price, alert limit). The event stream follows `docs/adr/0003-alert-stream-event-journal-with-epoch.md`; creation-time rejection of crossed levels follows `docs/adr/0004-reject-alert-level-already-crossed.md`; the single public origin and cookie identity follow `docs/adr/0005-web-origin-only-with-cookie-identity-stub.md` (proposed with this spec). Threats and mitigations: `threat-model.md` next to this file.

Naming used below: the **alerts API** is the internal service that owns alerts, the alert engine and the price service mock; the **web app** is the only origin the browser talks to; it renders the Alerts page and relays requests to the alerts API. Framework and library choices are left to the plan.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - User creates an alert and it triggers exactly once (Priority: P1)

A user picks a symbol (BTCUSDT, ETHUSDT or SOLUSDT), a condition (crossing up or crossing down) and a level, optionally adds a note, and creates an alert. When a price tick reaches the level in the chosen direction, the alert becomes triggered with that tick's price and time, once and for ever.

**Why this priority**: This is the whole value of the mini app; everything else delivers or displays it.

**Independent Test**: Against the alerts API with ticks fed manually, create alerts for one user, send ticks, and read the alert list; no browser or stream involved.

**Acceptance Scenarios**:

1. **Given** BTCUSDT last price 97000, **When** the user creates `crossing_up` at level `"100000"`, **Then** the response is `201` with an alert `status: active`, `level: "100000"`, `note: null`, `triggeredAt`/`triggeredPrice`/`cancelledAt` all `null` [D4, D7].
2. **Given** that active alert, **When** ticks `99999.99` then `100000.12` arrive, **Then** the alert triggers on the second tick with `triggeredPrice: "100000.12"` and `triggeredAt` equal to that tick's time [D17].
3. **Given** that triggered alert, **When** later ticks fall below and rise above 100000 again, **Then** the alert stays triggered with the same price and time [D6, D17].
4. **Given** BTCUSDT last price 97000 and an active `crossing_down` alert at `"95000"`, **When** a tick of exactly `95000` arrives, **Then** it triggers (touching counts) [D17].
5. **Given** BTCUSDT last price 97000, **When** the user creates `crossing_up` at `"97000"` or `"90000"`, or `crossing_down` at `"97000"` or `"98000"`, **Then** the request is rejected with `400 level_already_crossed` [D9, ADR-0004].
6. **Given** no price tick has arrived yet for SOLUSDT, **When** the user creates any alert for SOLUSDT, **Then** it is rejected with `503 price_unavailable` [D9]. The running service starts every symbol at a start price (data-model → PriceBook), so this case is reachable only for a PriceBook built without one and is verified by unit tests, not in the running app.
7. **Given** a level `"100000.50"`, **When** created, **Then** the stored and returned level is `"100000.5"`; `"100000.00"` becomes `"100000"` [D5].
8. **Given** three active `crossing_up` alerts at 98000, 99000, 101000 created in that order, **When** one tick of 100000 arrives, **Then** the first two trigger and their trigger events are emitted in creation order; the third stays active [D19].

---

### User Story 2 - Safe and bounded alert creation and cancellation (Priority: P1)

Every write is identified, validated, idempotent on retry and rate-limited. A user has at most 20 active alerts and can cancel any of their own active alerts.

**Why this priority**: Constitution V; without it alerts can be created for other users, duplicated on retry, or used to exhaust the service.

**Independent Test**: Against the alerts API only: send requests with missing/invalid identity, invalid bodies, repeated idempotency keys, bursts, and cancellations, and check status codes, bodies and resulting state.

**Acceptance Scenarios**:

1. **Given** no or a malformed user identity (e.g. empty, `a b`, 65 characters), **When** any alerts endpoint is called, **Then** it answers `401 unauthenticated` and nothing changes [D3].
2. **Given** a valid identity, **When** `POST` comes without `Idempotency-Key` or with one of 7 characters, **Then** `400 idempotency_key_required` [D11].
3. **Given** a body with `level` as a JSON number, `"0"`, `"01"`, `"1e5"`, `"1.123456789"`, or a 13-digit integer part, or symbol `XRPUSDT`, or condition `crossing`, **Then** `422 validation_failed` with `issues` naming the field path [D7, D8].
4. **Given** a note `"  take profit  "`, **When** created, **Then** the note is `"take profit"`; a note of only spaces is stored as `null`; a note of 141 characters after trim, or containing a control character, → `422` [D7].
5. **Given** a body over 4 KiB, **Then** `413` [D7].
6. **Given** a successful `POST` with key K, **When** the same request with key K is repeated, **Then** the identical `201` response is returned and only one alert exists; `"100000.0"` vs `"100000"` counts as the same body [D11].
7. **Given** key K already used, **When** reused with a different level, **Then** `409 idempotency_conflict` [D11].
8. **Given** key K stored with `400 level_already_crossed`, **When** repeated after the price moved back, **Then** the stored rejection is returned again [D11, ADR-0004].
9. **Given** 20 active alerts, **When** a 21st is created, **Then** `400 alert_limit_reached`; **Given** one of them is cancelled or triggered, **Then** a new one is accepted [D10].
10. **Given** a full bucket, **When** 11 writes arrive at the same instant, **Then** 10 succeed and the 11th gets `429 rate_limited` with `Retry-After`; after 200 ms one more write is allowed [D12].
11. **Given** the user's active alert, **When** cancelled, **Then** `200` with `status: cancelled` and `cancelledAt` set; cancelling again → `200` with the same alert [D14].
12. **Given** another user's alert id or an unknown UUID v4, **When** cancelled, **Then** `404 alert_not_found`; a non-UUID-v4 id → `422`; a triggered alert → `409 alert_not_active` [D14].

---

### User Story 3 - Alerts page with server-rendered list, create form and cancel (Priority: P1)

The user opens the Alerts page. The first list arrives already rendered; the form shows the current price of the selected symbol; the list shows statuses and a Cancel button on active alerts.

**Why this priority**: The task's user-facing surface; without it the feature is not usable by a person.

**Independent Test**: Open the page in a browser with the alerts API in manual price mode; sign in, create, cancel, and see field errors; no live triggering needed.

**Acceptance Scenarios**:

1. **Given** no valid identity cookie, **When** the user opens `/alerts`, **Then** a "Sign in as" form is shown; submitting a valid user id shows the user's alerts; an invalid value shows a field error and sets nothing [D2].
2. **Given** a signed-in user with alerts, **When** the page loads, **Then** the list is present in the initial page content, newest first [D15, D30].
3. **Given** a signed-in user with none, **Then** "No alerts yet" is shown [D37].
4. **Given** the form, **When** the user submits an empty or malformed level, **Then** the field error appears next to the level field without a request; server `422` issues appear next to the matching fields; other errors appear as one line above the form [D36].
5. **Given** a valid submission, **When** the server answers `201`, **Then** the form is cleared and the new alert appears once in the list (not twice when its creation event also arrives) [D36].
6. **Given** the symbol BTCUSDT is selected, **Then** its current price appears next to the form exactly as the server sent it, or "—" before the first price [D35].
7. **Given** an active alert, **When** the user clicks Cancel, **Then** its status changes to cancelled after the server confirms; if the server answers an error (e.g. `409` because it already triggered), a toast shows the message [D37].
8. **Given** the alerts API is unreachable when the page is rendered, **Then** the page still renders with an empty list, the banner "Could not load alerts" and the indicator `reconnecting` [D30].

---

### User Story 4 - Live updates, trigger toasts and recovery after disconnect (Priority: P2)

While the page is open, the user sees prices move, sees their alerts change status in real time (also changes made in another tab), and gets a toast when an alert triggers. After a dropped connection the page reconnects by itself, delivers the triggers it missed, and ends up equal to the server.

**Why this priority**: The task's real-time requirement; the page is already useful without it (P1), but notification at the moment of crossing is the point of an alert.

**Independent Test**: With manual price mode, open the page, send a crossing tick, check the toast and status; then stop the alerts API, trigger nothing / restart it, or cut the connection, send ticks while disconnected, and check replayed toasts and final list.

**Acceptance Scenarios**:

1. **Given** an open page with an active `crossing_up` at 100000 on BTCUSDT, **When** a tick of 100000.12 arrives, **Then** the row becomes triggered with `triggeredPrice` 100000.12 and a toast "BTCUSDT ↑ 100000 — triggered at 100000.12" (plus the note, as text) appears for 8 s [D38].
2. **Given** two tabs of the same user, **When** an alert is created or cancelled in one, **Then** the other tab's list shows the change without reload [D23].
3. **Given** the connection drops and an alert triggers while disconnected, **When** the page reconnects within the server's event history, **Then** the missed trigger is delivered, shown as a toast, and the list equals the server's [D25, D31, D38].
4. **Given** the alerts API restarted (all state lost) while the page was disconnected, **When** the page reconnects, **Then** it receives a resync, refetches the list, and the list equals the server's (empty) [D24, D25, D31].
5. **Given** a resync after which an alert that was active locally is triggered in the new list, **Then** a toast is shown for it [D38].
6. **Given** the stream is not open or a resync is pending, **Then** the indicator shows `connecting` (first connect) or `reconnecting`, and the list stays visible but dimmed; once the stream is open and any resync is applied, it shows `live` [D34].
7. **Given** five triggers arrive at once, **Then** three toasts are visible and the rest collapse into "+2 more" [D38].
8. **Given** the alerts API is down, **Then** the page retries with growing waits: first attempt within 5 s, then ≈0.5 s, ≈1 s, … capped at ≈10 s (each ±20%) [D32].
9. **Given** an open page, **Then** prices next to the form update at most twice per second per symbol and are taken from the stream [D26, D35].

---

### User Story 5 - Deterministic price source for testing and a realistic one for demos (Priority: P3)

By default the alerts API generates a random walk of prices for the three symbols; for end-to-end tests it runs in a manual mode where ticks are injected through a test-only entry point.

**Why this priority**: Needed to verify the feature deterministically; it does not add user value by itself.

**Independent Test**: Start the alerts API in each mode and observe ticks / the presence of the test entry point.

**Acceptance Scenarios**:

1. **Given** random mode, **Then** each symbol gets a tick every 100 ms starting from BTCUSDT 97000, ETHUSDT 3500, SOLUSDT 180, each step changing the price by at most ±0.05%, rounded to 0.01 half-to-even (BTC moves at most ±48.50 per tick at the start) [D20].
2. **Given** manual mode, **Then** no ticks arrive unless injected, start prices are the same, and injected ticks go through the same validation as generated ones [D22].
3. **Given** random mode, **Then** the test tick entry point does not exist (`404`), and it is never reachable through the web app in any mode [D22].
4. **Given** the price mode setting has any value other than `random` or `manual`, **Then** the alerts API refuses to start with an error naming the setting [D22].

---

### Edge Cases

- A tick jumps over several levels at once: every crossed alert triggers on that tick, in creation order [D17, D19].
- A tick exactly equal to a level triggers the alert (touching counts) [D17].
- Cancellation and a crossing tick at the same time: whichever the service processes first wins; the loser gets `409 alert_not_active` or the alert never triggers [D14].
- A tick with a time not later than the previous tick of the same symbol, an unknown symbol, a malformed or zero price, or a malformed time: dropped and logged, no alert affected [D21].
- A user with 100 inactive alerts gets another one inactive: the oldest inactive alert disappears from both the server list and a live client list, without an event [D16].
- Reconnect with an event id older than the user's last 200 events, ahead of them, from another process run, or malformed: the server sends `resync` first [D25].
- Reconnect with `<epoch>-0` while the history still starts at event 1: everything is replayed; if older events were already dropped: `resync` [D25].
- The client receives an event it already applied (same or lower sequence): ignored [D31].
- The client receives an unknown event type: ignored and logged; an invalid price: dropped; an invalid alert event or one from another process run without a preceding `resync`: treated as a gap and the list is refetched [D33].
- No data, not even a heartbeat, for 30 s: the client closes and reconnects [D27, D32].
- A connection that stays open ≥ 5 s resets the backoff; shorter ones keep growing it [D32].
- A 6th concurrent stream for the same user: `429 too_many_streams` [D27].
- A slow reader whose unsent data exceeds 1 MiB is disconnected [D27].
- The web app cannot reach the alerts API: `502 upstream_unavailable`; no answer within 5 s: `504 upstream_timeout` [D28, D29].
- A browser sends its own `X-User-Id` header: dropped by the web app; identity comes only from the cookie [D2].
- An invalid identity cookie: deleted, and the sign-in form is shown [D2].
- The form gets a `5xx`, timeout or network error: the retry reuses the same idempotency key, so at most one alert is created; after a final answer or any field change, a new key is used [D36].
- A note containing markup such as `<img src=x onerror=…>`: shown literally as text everywhere, including toasts [D38].

## Requirements *(mandatory)*

### Functional Requirements

**Identity and topology**

- **FR-001**: The browser MUST reach the feature only through the web app's origin; the alerts API MUST listen on the loopback interface only, and the web app MUST locate it through one configuration setting (default `http://127.0.0.1:4000`) [D1, ADR-0005].
- **FR-002**: The user's identity MUST come from an httpOnly, `SameSite=Lax` cookie `uid` whose value matches `^[A-Za-z0-9_-]{1,64}$`. Without a valid cookie the Alerts page MUST show a "Sign in as" form; submitting it validates the value server-side and sets the cookie. An invalid cookie MUST be deleted and the form shown [D2].
- **FR-003**: The web app MUST derive the identity header sent to the alerts API from the cookie only, and MUST drop any identity header sent by the browser [D2].
- **FR-004**: The alerts API MUST read identity at one single place from the identity header (same regex); missing or invalid → `401 {"code":"unauthenticated","detail"}` on every endpoint [D3].

**Alert model**

- **FR-005**: An alert MUST have exactly: `id` (UUID v4), `symbol`, `condition`, `level`, `note` (string or `null`), `status` ∈ {`active`, `triggered`, `cancelled`}, `createdAt`, `triggeredAt`, `triggeredPrice`, `cancelledAt`. `triggeredAt`/`triggeredPrice` are `null` unless triggered; `cancelledAt` is `null` unless cancelled [D4].
- **FR-006**: The alert's comparison price MUST be named `level` (not `price`, as in the task's example) [D4].
- **FR-007**: All times MUST match `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$`. `createdAt` and `cancelledAt` come from the service clock; `triggeredAt` is the triggering tick's time [D4].
- **FR-008**: `level` MUST be returned canonical (no trailing fractional zeros, no trailing dot). `triggeredPrice` MUST be the tick's price string unchanged. Prices and levels MUST be compared exactly (scaled integers, 8 decimal places) and never through binary floating point [D5, constitution I].
- **FR-009**: Status transitions MUST be only `active → triggered` (by a tick) and `active → cancelled` (by the owner); both are terminal [D6].
- **FR-010**: One shared set of schemas (create request, alert, price tick, stream events) MUST validate both the alerts API input and the web app form, and the types used by both sides MUST be derived from those schemas, not written twice [task step 1, D7].

**Create alert (`POST /alerts`)**

- **FR-011**: The request body MUST be: `symbol` exactly one of `BTCUSDT`, `ETHUSDT`, `SOLUSDT`; `condition` exactly `crossing_up` or `crossing_down`; `level` a JSON string matching `^(0|[1-9][0-9]{0,11})(\.[0-9]{1,8})?$` with value > 0 (JSON number rejected); optional `note`, trimmed, then 1..140 characters without control characters (`\p{Cc}`); empty after trim = `null`. Unknown fields MUST be ignored (stripped). Any violation → `422` [D7].
- **FR-012**: A body larger than 4 KiB MUST be refused with `413` [D7].
- **FR-013**: Validation errors MUST have the form `422 {"code":"validation_failed","detail","issues":[{"path","message"}]}`; business errors `{"code","detail"}` [D8].
- **FR-014**: A `crossing_up` alert MUST require `level` strictly above the symbol's last price, and `crossing_down` strictly below; otherwise `400 level_already_crossed`. With no tick for the symbol yet → `503 price_unavailable` [D9, ADR-0004].
- **FR-015**: A user MUST have at most 20 active alerts (the alert limit); the 21st → `400 alert_limit_reached`. Triggered and cancelled alerts MUST NOT count [D10].
- **FR-016**: `Idempotency-Key` MUST be required and match `^[A-Za-z0-9_-]{8,64}$`; missing or invalid → `400 idempotency_key_required`. Keys MUST be scoped per user, the latest 100 per user kept [D11].
- **FR-017**: A repeated key with the same normalised body (validated values, canonical level, trimmed note) MUST return the stored response (same status and body, even if the alert changed since). A repeated key with a different body → `409 idempotency_conflict`. Only `201`, `400 alert_limit_reached` and `400 level_already_crossed` MUST be stored; all other outcomes leave the key unused [D11, ADR-0002].
- **FR-018**: `POST` and `DELETE` MUST be rate-limited per user by a token bucket of capacity 10 refilled at 5 tokens per second; an empty bucket → `429 {"code":"rate_limited"}` with `Retry-After`. Retries MUST consume tokens [D12].
- **FR-019**: `POST` checks MUST run in this order: identity (401) → rate limit (429) → idempotency key format (400) → body size and schema (413 / 422) → idempotency lookup (replay / 409) → alert limit, price availability, level side → `201` with the alert [D13].

**Cancel alert (`DELETE /alerts/:id`)**

- **FR-020**: Checks MUST run: identity → rate limit → id is a UUID v4 (else `422`) → domain. Unknown id or another user's alert → `404 alert_not_found` (existence not revealed). Active → becomes cancelled with `cancelledAt` → `200` with the alert. Already cancelled → `200` with the same alert. Triggered → `409 alert_not_active` [D14].
- **FR-021**: A cancellation and a tick that crosses the same alert MUST be resolved by processing order: exactly one of them takes effect [D14].

**List alerts (`GET /alerts`)**

- **FR-022**: The list MUST return `200 {"lastEventId","alerts":[…]}` with both values taken at the same instant; alerts are all stored alerts of the user, ordered by `createdAt` descending then `id` descending, without pagination [D15].
- **FR-023**: Per user, the newest 100 inactive alerts MUST be kept; older ones MUST be evicted (oldest `createdAt`, then `id`) without an event. The retention rule MUST be one shared definition applied identically by the alerts API and by the page's live list [D16].

**Alert engine**

- **FR-024**: On each valid price tick, a `crossing_up` alert MUST trigger on the first tick with price ≥ level, and `crossing_down` on the first tick with price ≤ level; triggering sets `status: triggered`, `triggeredPrice`, `triggeredAt`. An alert MUST trigger at most once [D17].
- **FR-025**: Processing one tick MUST cost O(log n + k) amortised, where n is the number of active alerts of the symbol and k the number triggered; it MUST NOT visit every active alert of the symbol. Creating an alert MUST cost O(log n) [D18, task step 2].
- **FR-026**: Alerts triggered by the same tick MUST emit their trigger events in `createdAt` ascending then `id` ascending order [D19].

**Price service mock**

- **FR-027**: In random mode, start prices MUST be BTCUSDT 97000, ETHUSDT 3500, SOLUSDT 180; every 100 ms per symbol the price MUST be multiplied by a seeded uniform random factor in [−0.05%, +0.05%] and rounded to 0.01 half-to-even, using exact decimal arithmetic. Clock, scheduler and random source MUST be replaceable for tests [D20].
- **FR-028**: Every tick MUST be validated: symbol one of the three; price matches the level format and is > 0; time matches the FR-007 format and is later than the previous tick of that symbol. Invalid ticks MUST be dropped and logged [D21].
- **FR-029**: The price mode setting MUST accept exactly `random` (default) or `manual`; any other value MUST stop startup with an error naming the setting. In manual mode there MUST be no random walk, the start prices are the same, and ticks MUST come only from `POST /__test/ticks` (body: a price tick, validated as FR-028). That endpoint MUST exist only in manual mode and MUST NOT be reachable through the web app [D22].

**Event stream (`GET /alerts/stream`)**

- **FR-030**: The stream MUST deliver to the current user only: `alert.created`, `alert.cancelled`, `alert.triggered` (full alert, with an event id); `price` (`{symbol, price, ts}`, no id); `resync` (no data, no id). A user MUST see only their own alert events [D23].
- **FR-031**: Alert event ids MUST be `<epoch>-<seq>` matching `^[0-9a-z]{8}-(0|[1-9][0-9]{0,15})$`, where `epoch` is random per service run and `seq` counts per user from 1; `<epoch>-0` means "no events yet". The last 200 alert events per user MUST be kept [D24, ADR-0003].
- **FR-032**: On connect with `Last-Event-ID`: same epoch and `seq` within the kept events, equal to the newest, or `0` while the kept events still start at 1 → replay every later event, then live events. Older than the kept events, ahead of them, another epoch, or malformed → `resync` first, then live events. Without the header → live events only [D25].
- **FR-033**: Every 500 ms, for each of the three symbols, the stream MUST send the latest price if it changed since the last `price` sent on that connection (all three symbols, not only those with alerts) [D26].
- **FR-034**: The stream MUST send a heartbeat every 10 s; allow at most 5 concurrent streams per user (6th → `429 {"code":"too_many_streams"}`); close a connection whose unsent data exceeds 1 MiB; and close all streams and stop the ticker on shutdown [D27].

**Web app relay**

- **FR-035**: Relayed requests MUST time out after 5 s → `504 {"code":"upstream_timeout"}`; an unreachable alerts API → `502 {"code":"upstream_unavailable"}`; otherwise the alerts API's status and body pass through unchanged. `Idempotency-Key` and `Last-Event-ID` MUST be forwarded [D28].
- **FR-036**: For the stream, the relay MUST answer `504`/`502` if the alerts API sends no response headers within 5 s or refuses; MUST end the browser's response when the upstream breaks; and MUST NOT buffer the stream [D29].

**Alerts page**

- **FR-037**: The initial list MUST be fetched and rendered on the server for the cookie's user (5 s timeout). On failure the page MUST render an empty list, the banner "Could not load alerts" and the indicator `reconnecting`, then fetch the list from the browser with backoff before opening the stream [D30].
- **FR-038**: The page MUST connect with `Last-Event-ID` = the last applied event id (the list's `lastEventId` the first time); ignore alert events with `seq` ≤ the last applied one in the same epoch; on `resync` refetch the list, replace it and continue from its `lastEventId`; apply events through one pure state transition (create / cancel / trigger by `id`, then the FR-023 retention) [D31].
- **FR-039**: The page MUST use its own stream reader (not the browser's built-in one) so it can send `Last-Event-ID` on every connect and control reconnection. Reconnect delay MUST be `min(10000, 500 × 2^attempt) × (0.8 + 0.4 × random)` ms with `attempt` from 0; the backoff MUST reset only after a connection stayed open ≥ 5 s; a connection with no bytes for 30 s MUST be closed; a list request unanswered within 5 s counts as failed and retries with the same backoff. Timers and randomness MUST be replaceable for tests [D32].
- **FR-040**: The page's message parser MUST never throw: unknown event type → ignored and logged; invalid `price` → dropped; invalid alert event, or an alert event of another epoch without a preceding `resync` → treated as a gap (refetch as on `resync`); invalid list response → failed fetch (backoff) [D33].
- **FR-041**: A connection indicator with `role="status"` MUST show `connecting` (first connect), `live` (stream open and any pending resync list applied) or `reconnecting`. While not `live`, the list MUST stay visible and dimmed [D34].
- **FR-042**: Next to the form the page MUST show the selected symbol's current price as the server's string unchanged, or "—" before the first `price`. Prices MUST be buffered and shown at most every 250 ms; alert events MUST be applied immediately [D35].
- **FR-043**: The form MUST validate with the shared schema on submit; show field errors next to fields; map server `422` issues by `path`; show other errors (400/409/429/5xx) as one line above the form; send the user's input as the request body, leaving `note` out when it is empty after trim (never `"note": null`, which the API rejects with `422`); disable submit while in flight; clear itself after `201` and add the returned alert, de-duplicating the later `alert.created` by `id`. It MUST NOT pre-check the level side; the server decides [D36].
- **FR-044**: The form MUST generate the idempotency key as 32 hex characters from a cryptographic random source; a new key MUST be generated when any field changes and after a final response (2xx or 4xx); after a 5xx, timeout or network error the same key MUST be reused for the retry [D36].
- **FR-045**: The list MUST show symbol, condition (↑ / ↓), level, note, status, `createdAt`, and for triggered alerts `triggeredPrice` and `triggeredAt`; times in the browser's time zone as `HH:mm:ss`, with the date when not today; "No alerts yet" when empty; the page (form, current price, indicator and list) MUST fit a 375 px wide window without horizontal scrolling, also with the longest level and a 140-character note; at any width short values (symbol, condition, level, status, times, triggered price, the Cancel button and the column headers) MUST NOT break inside a word, only the note wraps; "Cancel" only on active alerts, without a confirmation dialog; the status changes on the server's `200`, not optimistically; a cancel error shows a toast with the message [D37].
- **FR-046**: A toast MUST be shown for every `alert.triggered` (live or replayed), e.g. "BTCUSDT ↑ 100000 — triggered at 100000.12", plus the note if present; after a resync, for every alert that was active locally and is triggered in the new list. Each toast MUST last 8 s; at most 3 are visible and the rest collapse into "+N more" [D38].
- **FR-047**: User-provided text (note, user id) MUST be rendered as text only, never as markup, in the list, the form and toasts [D38].
- **FR-048**: Every timer, stream and subscription of the page MUST be released when the page is left [NFR].

### Key Entities

- **Price tick**: one price update for one symbol: symbol, price (decimal string), time. Ticks of a symbol are strictly increasing in time.
- **Alert**: a user's request to be notified once when one symbol's price crosses a level in a condition's direction; fields per FR-005; owned by exactly one user.
- **User's alert list**: ≤ 20 active and ≤ 100 inactive alerts of one user, newest first, with the position (`lastEventId`) in the user's event history.
- **Alert event**: a change to one of the user's alerts (created, cancelled, triggered) carrying the full alert and an id `<epoch>-<seq>`; the last 200 are kept per user.
- **Idempotency record**: per user and key: the normalised request and the stored response; the latest 100 per user.
- **Stream connection**: one live delivery channel of one user (≤ 5 per user), with its own record of last prices sent.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In 100% of tested crossing scenarios (exact touch, jump over several levels, repeated recrossing) each alert triggers exactly once, with the price and time of the first crossing tick.
- **SC-002**: With 10 000 active alerts on one symbol, processing a tick that triggers k alerts takes a number of operations bounded by c·(log n + k), demonstrated by an operation count, not wall time; a tick that triggers nothing touches no more than a constant number of alerts.
- **SC-003**: Repeating any create request with the same key any number of times creates at most one alert; this holds across server errors and network errors seen by the page.
- **SC-004**: After any disconnect (stream cut, alerts API restart, 30 s silence), once the indicator shows `live` the page's list equals the server's list in 100% of tested cases, and every trigger that happened while disconnected is shown as a toast.
- **SC-005**: A connected user sees an alert become triggered and the toast within 1 s of the crossing tick (local environment).
- **SC-006**: Prices on the page update no more than 2 times per second per symbol; displayed prices are always identical to the server's strings.
- **SC-007**: With the alerts API down, the page's waits between attempts never exceed 12 s, and it recovers by itself within one wait after the API is back.
- **SC-008**: Per-user memory is bounded: never more than 20 active and 100 inactive alerts, 200 kept events, 100 idempotency records and 5 streams.
- **SC-009**: No user can read, create, cancel or receive events for another user's alerts through the web app, verified by tests per endpoint.

## Assumptions

- One alerts API process; all state is in memory and lost on restart; the random epoch in event ids makes clients resync after a restart.
- Mock identity: anyone who signs in with a user id is that user; real authentication is out of scope. The alerts API trusts the identity header because it is reachable only from the same machine (see `threat-model.md`).
- Exactly three symbols; no endpoint to list symbols.
- New code roots (alerts API, web app, shared schemas package) are added by the plan; the existing `backend/` and `frontend/` are not touched.
- The web app framework can relay a streamed response without buffering (to be verified in the plan).
- "Previous price" for a new alert is the last price at creation; FR-014 guarantees the level is on the far side of it.
- SC-005 latency is measured on a single developer machine without network delays.
- Time, randomness, id generation, epoch and schedulers are injectable on both sides so every rule is testable deterministically.

### Out of Scope

- Database, Redis, message broker, real authentication, push or Telegram delivery in code.
- Several alerts API instances and exactly-once delivery across instances (discussed in the plan's "Scaling notes" and ADRs only).
- Editing an alert (cancel and create instead), alert expiry, symbols beyond the three.
- Changes to `backend/` and `frontend/`.
