# Feature Specification: Tournament Leaderboard

**Feature Branch**: `T-003-tournament-leaderboard`

**Created**: 2026-12-03

**Status**: Draft

**Input**: User description: "T-003 Trading tournament leaderboard (fullstack): participants trade with virtual money, are ranked by PnL %, and see the leaderboard update in real time. Sources: `.ai/tasks/T-003-tournament-leaderboard.md`, `.ai/tasks/T-003.decisions.md`."

Decision IDs in brackets (e.g. [D7]) refer to `.ai/tasks/T-003.decisions.md`; assumptions are [A1]–[A4] there. Terms follow `GLOSSARY.md`, section "Tournament". The feed design follows `docs/adr/0001-full-state-versioned-leaderboard-feed.md`; trade idempotency follows `docs/adr/0002-mandatory-trade-idempotency-key.md`. Threats and mitigations: `threat-model.md` next to this file.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Participant trades with virtual money (Priority: P1)

A user of the Tournament mini app buys or sells BTCUSDT or ETHUSDT at the current price. Their first accepted trade makes them a participant with the starting deposit of 10,000 USDT. Every trade settles immediately against cash; the user cannot spend more cash than they have or sell more than their position.

**Why this priority**: Without trades there are no participants and nothing to rank.

**Independent Test**: With a controlled current price, submit trades for one user and check the returned cash and position after each, and the rejection codes on the boundaries; no leaderboard or real-time feed involved.

**Acceptance Scenarios**:

1. **Given** a user who has never traded in `demo` and BTCUSDT at 97000, **When** they buy qty `"0.05"` BTCUSDT, **Then** the trade is accepted with price `"97000"`, cash `"5150"`, position `"0.05"`, and the user becomes a participant [D5, D8, D12].
2. **Given** a participant with cash 5150 and BTCUSDT at 103000, **When** they buy qty `"0.05"` (cost exactly 5150), **Then** the trade is accepted and cash becomes `"0"` (spending all cash is allowed) [D8].
3. **Given** a participant with cash 5150 and BTCUSDT at 103000, **When** they buy qty `"0.05000001"` (cost above cash), **Then** the trade is rejected with `insufficient_cash` and nothing changes [D8].
4. **Given** a participant with position 0.05 BTCUSDT, **When** they sell qty `"0.05"`, **Then** the trade is accepted and the position becomes `"0"`; **When** they instead sell `"0.05000001"`, **Then** it is rejected with `insufficient_position` [D8].
5. **Given** a user who has never traded, **When** their first trade is rejected (any reason), **Then** they do not become a participant and do not appear on the leaderboard [D5].
6. **Given** a user who has never traded, **When** they sell any quantity, **Then** it is rejected with `insufficient_position` (no short selling) [D8].

---

### User Story 2 - Safe and authorised trade submission (Priority: P1)

The trade endpoint only acts for the authenticated user, rejects malformed input before any effect, makes retries of the same request safe, and limits how fast one user can submit.

**Why this priority**: A trade moves virtual money; forged identity, double execution on retry or flooding would break the tournament's fairness (constitution V).

**Independent Test**: Submit requests with missing/invalid/mismatched identity, malformed bodies, repeated idempotency keys and bursts, with time controlled by the test, and check status codes, error codes and that state is unchanged where expected.

**Acceptance Scenarios**:

1. **Given** no or an invalid user identity, **When** a trade is submitted, **Then** it is refused with `unauthenticated` [D6].
2. **Given** authenticated user `alice`, **When** she submits a trade whose body `user_id` is `bob`, **Then** it is refused with `forbidden` and nothing changes [D6].
3. **Given** a body with `qty` as a JSON number, `qty` `"0"`, `qty` with 9 decimals, `side` `"BUY"`, or `symbol` `"btcusdt"`, **When** it is submitted, **Then** it is rejected as invalid input; with 8 decimals and value > 0 it is accepted [D7].
4. **Given** a well-formed symbol other than BTCUSDT / ETHUSDT (e.g. `SOLUSDT`), **When** it is submitted, **Then** it is rejected with `unknown_symbol` [D7].
5. **Given** a trade accepted with idempotency key `K`, **When** the same request with key `K` and an equivalent body (`"0.10"` vs `"0.1"`) is sent again, **Then** the original response is returned unchanged and the trade is not executed again [D9].
6. **Given** a trade with key `K` rejected with `insufficient_cash`, **When** it is retried with key `K` after the price fell enough to afford it, **Then** the same `insufficient_cash` rejection is returned; a new key is needed for a new attempt [D9, ADR-0002].
7. **Given** key `K` already used, **When** a request with key `K` and a different body is sent, **Then** it is refused with `idempotency_conflict` [D9].
8. **Given** a request without an idempotency key or with a malformed one, **When** it is submitted, **Then** it is refused with `idempotency_key_required` [D9].
9. **Given** a user who has used up their allowance (default 10 requests in a burst, refill 5 per second), **When** they submit again, **Then** the request is refused with `rate_limited` and a retry-after hint; retries with a known key also consume allowance [D10].
10. **Given** an unknown but well-formed tournament id, **When** a trade is submitted, **Then** it is refused with `tournament_not_found`; a malformed tournament id is rejected as invalid input [D4].

---

### User Story 3 - Anyone views the leaderboard snapshot (Priority: P1)

Anyone can request the current leaderboard of a tournament: the top N participants by PnL % plus, for an identified user, their own standing, together with the leaderboard version.

**Why this priority**: This is the core read of the feature and the base for the real-time view.

**Independent Test**: Put participants with known cash and positions into state, set prices, run one leaderboard tick, then request the leaderboard with different `limit` values and identities.

**Acceptance Scenarios**:

1. **Given** a participant who bought 0.05 BTCUSDT at 97000 (cash 5150) and BTCUSDT now at 97970, **When** the leaderboard is recomputed, **Then** their equity is 10048.5 and PnL % is shown as `"0.49"` [D15].
2. **Given** participants with exact PnL % of 1.5, 0.7, 0.7 and −0.2, **When** the leaderboard is requested, **Then** ranks are 1, 2, 2, 4; the two tied participants are ordered by user id ascending [D16].
3. **Given** two participants with exact PnL % 0.004 and 0.001, **When** the leaderboard is requested, **Then** both show `"0.00"` but get ranks 1 and 2 [D16].
4. **Given** a participant whose exact PnL % is slightly negative and rounds to zero, **When** shown, **Then** it reads `"0.00"`, never `"-0.00"` [D15].
5. **Given** 25 participants, **When** the leaderboard is requested without `limit`, **Then** 20 entries are returned; `limit` 1 and 100 are accepted; `limit` 0 and 101 are rejected as invalid input; a `limit` that falls inside a tie cuts by position [D16, D18].
6. **Given** an identified user ranked 23rd, **When** they request the leaderboard, **Then** `standing` holds their rank 23 and PnL %; for a user in the top, `standing` is filled too; for a non-participant or a request without identity, `standing` is empty; an invalid identity is refused with `unauthenticated` [D18].
7. **Given** a trade accepted between two leaderboard ticks, **When** the leaderboard is requested before the next tick, **Then** the trade is not yet reflected; it appears after the next tick, at most 500 ms later [D17, ADR-0001].
8. **Given** a tick on which no participant joined, no rank changed and no rounded PnL % changed, **When** the leaderboard is requested, **Then** the version `seq` is unchanged; after a tick with any such change it is exactly one higher [D17].

---

### User Story 4 - Real-time leaderboard feed (Priority: P2)

A client keeps a live connection to the tournament and receives the current view immediately on connect, then a new full view whenever its top or its standing changes, at most twice per second, no matter how often prices move.

**Why this priority**: Real-time updates are the visible value of the mini app, but depend on Stories 1 and 3.

**Independent Test**: With a controlled scheduler, open connections (with and without a user id), advance ticks, change prices and trades, and check exactly which messages each connection gets and when.

**Acceptance Scenarios**:

1. **Given** a tournament at version `seq` 7, **When** a client connects, **Then** it immediately receives a `snapshot` message with `seq` 7, the top 20 and its standing, without waiting for a tick [D20].
2. **Given** a connected client, **When** prices tick 5 times and several trades are accepted between two leaderboard ticks, **Then** the client receives nothing before the next leaderboard tick [D20].
3. **Given** a connected client whose top 20 and standing are unchanged after a tick (even if other participants outside its view changed), **When** the tick runs, **Then** it receives no message [D20].
4. **Given** a connected client whose view changed, **When** the tick runs, **Then** it receives one `update` message with the current tournament `seq` and the full view [D20].
5. **Given** a slow client that has not consumed an earlier update, **When** a newer update is produced, **Then** the newer one replaces the unsent older one [D21].
6. **Given** a connection request with an invalid user id, for an unknown tournament, or when 1000 connections are already open on that tournament, **When** it is attempted, **Then** it is refused before the connection is established [D19].
7. **Given** a connected client, **When** it sends a message, **Then** the message is ignored and logged; a message larger than 4 KiB closes the connection as "message too big" [D22].

---

### User Story 5 - Leaderboard view with highlighting, pinned standing and rank movement (Priority: P2)

The current user sees the top 20 table with their own row highlighted. If they are outside the top, their standing is pinned under the table. Rows show ▲ / ▼ when a participant moved up or down since the previous update. The view survives connection loss: it shows its status, keeps the last data visible, reconnects with growing delays and resynchronises from a fresh snapshot.

**Why this priority**: This is what the trader actually sees; it depends on Stories 3 and 4.

**Independent Test**: Render the view with a fake transport, fake timers and fixed randomness; feed snapshots and updates (valid, stale, invalid) and close events; check the rendered rows, indicators, status and the timing of reconnect attempts.

**Acceptance Scenarios**:

1. **Given** the current user is in the top 20, **When** the view renders, **Then** their row is highlighted and no pinned row is shown [D29].
2. **Given** the current user is ranked 23rd, **When** the view renders, **Then** their standing row (rank 23) is pinned under the table after a separator, highlighted [D29].
3. **Given** the current user has not traded, **When** the view renders, **Then** it shows "You have not traded in this tournament yet"; an empty leaderboard shows "No participants yet" [D29].
4. **Given** PnL % values `"0.49"`, `"-1.25"`, `"0.00"`, **When** shown, **Then** they read `+0.49%` (green), `-1.25%` (red), `0.00%` (neutral) [D29].
5. **Given** a participant at rank 5 in the previous applied state, **When** an update puts them at rank 3, **Then** their row shows ▲; at rank 7 → ▼; same rank → no indicator; a participant not present before → ▲. The indicator stays until the next applied state [D28].
6. **Given** an applied state with `seq` 12, **When** a message with `seq` 12 or lower arrives, **Then** it is ignored and nothing re-renders; a message with `seq` 15 is applied (skipped versions are fine) [D24, D27].
7. **Given** a message that fails validation (e.g. PnL `"0.5"`, rank 0, more than 100 entries, unknown type), **When** it arrives, **Then** it is dropped and logged, the view stays as it was and the connection is kept [D26].
8. **Given** the view is live, **When** the connection closes, **Then** the status becomes `reconnecting`, the last state stays visible and dimmed, and reconnect attempts follow delays of about 500, 1000, 2000 … ms (±20 % jitter), capped at 10000 ms [D25, D29].
9. **Given** a reconnect, **When** the connection opens, **Then** the view fetches a fresh snapshot, applies it, then applies buffered messages newer than the snapshot; ▲ / ▼ after the reconnect compare with the last state applied before the disconnect [D24, D28].
10. **Given** connections that die right after each snapshot, **When** this repeats, **Then** delays keep growing; the backoff resets only after a connection has stayed open for 5 s after a snapshot was applied [D25].
11. **Given** the snapshot request fails, returns invalid data or does not answer within 5000 ms, **When** this happens, **Then** it is retried with the same backoff [D25].
12. **Given** the view is unmounted, **When** cleanup runs, **Then** the connection is closed and no timers remain [NFR].

---

### User Story 6 - Demo tournament with moving data (Priority: P3)

A developer starts the backend with demo seeding and opens the app: the `demo` tournament has 30 bots and the `demo-user`, and rank changes are visible within seconds.

**Why this priority**: Makes the feature demonstrable end to end; not needed for correctness.

**Independent Test**: Start with seeding enabled and a fixed seed; check the seeded participants and their PnL ranges; watch the app for rank movement.

**Acceptance Scenarios**:

1. **Given** seeding is enabled, **When** the backend starts, **Then** `demo` has bots `bot-01` … `bot-30` with equity in [9800, 10200] and `demo-user` with no positions and PnL % exactly `"-0.50"` [D30].
2. **Given** the seeded demo is running, **When** the app is opened as `demo-user`, **Then** within a few seconds rounded PnL values change and ▲ / ▼ appear; `demo-user` is either highlighted inside the top or pinned below it, depending on that start's random draw [D30].
3. **Given** seeding is not enabled (default), **When** the backend starts, **Then** `demo` has no participants [D3, D30].

---

### Edge Cases

- Buy with cost exactly equal to cash is accepted; one smallest step more is `insufficient_cash` [D8].
- Sell of exactly the whole position is accepted; one smallest step more is `insufficient_position` [D8].
- `qty` with 8 decimals is valid, with 9 is invalid input; `qty` `"0"`, `"0.00000000"`, leading zeros (`"01"`), signs, exponents and JSON numbers are invalid input [D7].
- Symbol and side are case-sensitive; no normalisation [D7].
- Extra body fields are ignored [D7].
- The fill price is the current price at processing time; the price may differ from what the user saw [D8].
- PnL % rounding at a half (`x.xx5`) rounds up in magnitude (half-up); a negative value that rounds to zero is shown as `"0.00"` [D15].
- Equal exact PnL % share a rank; different exact values that round to the same text get different ranks [D16].
- `limit` inside a tie cuts by position, so some tied participants may be omitted [D16].
- Idempotency keys are scoped per tournament and user: the same key used by another user or in another tournament is independent [D9].
- Only domain outcomes (accepted, `insufficient_cash`, `insufficient_position`, `unknown_symbol`) are remembered for a key; any other refusal (invalid input, unauthenticated, forbidden, not found, conflict, rate-limited, missing key) leaves the key unused [D9].
- The leaderboard tick may run with no participants: version stays 0, entries empty [D17].
- The feed sends at most one message per connection per 500 ms after the initial snapshot; a burst of trades and price changes never causes an extra send [D20, NFR].
- The client sees a seq jump (e.g. 12 → 15) and applies it without resync [D24, ADR-0001].
- Snapshot fetched while live messages arrive: live messages with `seq` ≤ snapshot `seq` are discarded [D24].
- Repeated reconnect failures never wait more than 10 s × 1.2 between attempts [D25].
- The leaderboard may be silent for a long time (no view change); this is not treated as a dead connection [D25].
- Invalid configuration values (e.g. capacity `0`, refill `inf`, seeding `"true"`) prevent the service from starting, naming the setting [D3].

## Requirements *(mandatory)*

### Functional Requirements

**Tournaments and configuration**

- **FR-001**: The system MUST know a fixed set of tournaments, currently only `demo`; tournaments are not created at runtime, have no start/end or status, and trading is always open [D4].
- **FR-002**: A tournament id in any path MUST match `^[a-z0-9][a-z0-9-]{0,63}$`, else invalid input; a well-formed id that is not a known tournament MUST be refused with `tournament_not_found` [D4].
- **FR-003**: The system MUST read its settings once at startup and refuse to start on an invalid value, naming the setting [D3]:
  - `TOURNAMENT_RATE_LIMIT_CAPACITY`: integer ≥ 1, default 10.
  - `TOURNAMENT_RATE_LIMIT_REFILL_PER_SECOND`: finite number > 0, default 5.
  - `TOURNAMENT_SEED_DEMO`: exactly `"0"` or `"1"`, default `"0"`.
  - Price tick (100 ms), leaderboard tick (500 ms), connection limits and the tournament list are fixed, not configurable.

**Participants and trades**

- **FR-004**: A user MUST become a participant of a tournament on their first accepted trade there, with cash equal to the starting deposit of 10,000 USDT; a rejected trade MUST NOT create a participant [D5].
- **FR-005**: The system MUST accept trades at `POST /tournaments/{id}/trades` with body `{user_id, symbol, side, qty}` [task, D6, D7].
- **FR-006**: The acting user MUST come from authentication (currently a stub identity header, `^[A-Za-z0-9_-]{1,64}$`); missing or invalid identity MUST be refused with `unauthenticated`. Body `user_id` is required, MUST match the same pattern (else invalid input) and MUST equal the authenticated user, else `forbidden` [D6, A2].
- **FR-007**: Body validation [D7]:
  - `symbol`: string matching `^[A-Z0-9]{1,20}$`, else invalid input; well-formed but not `BTCUSDT` / `ETHUSDT` → `unknown_symbol`.
  - `side`: exactly `"buy"` or `"sell"`, else invalid input.
  - `qty`: a JSON string matching `^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$` with value > 0, else invalid input; a JSON number is invalid input.
  - Unknown extra fields are ignored.
- **FR-008**: A trade MUST fill at the current price at processing time. Buy: cost = qty × price; accepted iff cost ≤ cash, else `insufficient_cash`. Sell: accepted iff qty ≤ position, else `insufficient_position`. No fees, short selling or leverage; cash is not rounded [D8].
- **FR-009**: An accepted trade MUST respond as created with `trade_id` (a random unique id), `symbol`, `side`, `qty`, `price`, `cash` and `position`, the last two being the values after the trade [D12].
- **FR-010**: Every decimal value in responses MUST be an exact plain decimal string without exponent and without trailing zeros (`"5150"`, `"0.05"`, `"5149.9999"`) [D12].
- **FR-011**: Request handling MUST follow this order: input schema validation; authentication; rate limit; tournament exists; body `user_id` equals the authenticated user; idempotency lookup; trade rules [D11].

**Idempotency and rate limiting**

- **FR-012**: Every trade request MUST carry an `Idempotency-Key` header matching `^[A-Za-z0-9_-]{8,64}$`; missing or malformed → `idempotency_key_required` [D9, ADR-0002].
- **FR-013**: Keys MUST be scoped per (tournament, user). A repeated key with an equivalent validated body (compared after normalisation, so `"0.10"` equals `"0.1"`) MUST return the stored response (same status and body) without executing again; a repeated key with a different body MUST be refused with `idempotency_conflict` [D9].
- **FR-014**: Only domain outcomes MUST be stored for a key: accepted, `insufficient_cash`, `insufficient_position`, `unknown_symbol`. A replay of a stored rejection MUST return the same rejection even if prices changed since [D9, ADR-0002].
- **FR-015**: Trade submissions MUST be rate-limited per authenticated user with a token bucket (FR-003); when empty, the request MUST be refused with `rate_limited` and a retry-after hint. Replays of a known key consume allowance too [D10].

**Prices**

- **FR-016**: The system MUST provide current prices for BTCUSDT and ETHUSDT, starting at 97000 and 3500. Every 100 ms each price MUST move by a random factor uniformly within ±0.02 %, rounded to 0.01 half-to-even; the randomness is seedable and the clock and scheduler replaceable for tests [D14, A3].

**Leaderboard computation**

- **FR-017**: Equity MUST be cash plus every position valued at the current price; PnL % = (equity − 10000) / 10000 × 100 [D15].
- **FR-018**: Ranking MUST use the exact PnL %, descending, with competition ranking (1, 2, 2, 4); ties are ordered by user id ascending [D16].
- **FR-019**: PnL % MUST be shown as a string rounded to 2 decimals half-up, with negative zero shown as `"0.00"` [D15].
- **FR-020**: Every 500 ms, per tournament, the full ranking of all participants MUST be recomputed and cached. A version number `seq` (starting at 0 with an empty ranking) MUST increase by exactly 1 on a tick where the displayed ranking changed (set of participants, any rank, or any rounded PnL %), and stay the same otherwise. All reads (snapshot and feed) MUST come from this cache [D17, ADR-0001].

**Leaderboard snapshot**

- **FR-021**: `GET /tournaments/{id}/leaderboard?limit=N` MUST return `{seq, entries: [{rank, user_id, pnl_pct}], standing}` with entries in leaderboard order; `limit` is an integer 1..100, default 20, else invalid input; `limit` cuts by position [D16, D18]. This deliberately replaces the task's bare array, so that the version and standing come together with the entries.
- **FR-022**: The snapshot is public. Without identity, `standing` MUST be empty; with a valid identity, `standing` MUST be the user's `{rank, user_id, pnl_pct}` if they are a participant (even when inside the top), else empty; an invalid identity MUST be refused with `unauthenticated` [D18].

**Real-time feed**

- **FR-023**: The system MUST offer a real-time connection at `/tournaments/{id}/ws` with an optional `user_id` query parameter (same pattern as FR-006; a stub identity). A request with an invalid `user_id`, for an unknown tournament, or beyond 1000 open connections on that tournament MUST be refused before the connection is established [D19].
- **FR-024**: On connect, the server MUST immediately send `{type: "snapshot", seq, entries: top 20, standing}` [D20].
- **FR-025**: On each 500 ms tick, the server MUST send a connection `{type: "update", …}` (same shape, current `seq`) only if that connection's view (top 20 + its standing) differs from the last view sent to it. Trades and price ticks MUST NOT trigger a send [D20].
- **FR-026**: Each connection MUST hold at most one unsent update; a newer one replaces it [D21].
- **FR-027**: Client messages MUST be ignored and logged; a client message larger than 4 KiB MUST close the connection with "message too big" (1009) [D22].

**Errors**

- **FR-028**: Rejections MUST return `{code, detail}` with codes: `unauthenticated` (unauthenticated), `forbidden` (forbidden), `tournament_not_found` (not found), `idempotency_conflict` (conflict), `rate_limited` (too many requests), `insufficient_cash`, `insufficient_position`, `unknown_symbol`, `idempotency_key_required` (bad request). Schema errors use the standard invalid-input response [D13].

**Leaderboard view**

- **FR-029**: The view MUST be a reusable leaderboard component taking a tournament id and the current user id; it loads a snapshot, then follows the real-time feed. In development it talks to the real backend; automated tests use a fake transport [D23].
- **FR-030**: Synchronisation: on every (re)connect, open the feed and buffer its messages, fetch the snapshot, apply it, then apply buffered messages with `seq` greater than the snapshot's. Afterwards apply any message with `seq` greater than the last applied and ignore the rest. Skipped versions MUST NOT trigger a resync [D24, ADR-0001].
- **FR-031**: Reconnect on close or error with delay = min(10000, 500 × 2^attempt) × (0.8 + 0.4 × random) ms, attempt counting from 0. The attempt counter MUST reset only after a connection has stayed open for 5 s after a snapshot was applied. There is no inactivity watchdog. A failed or invalid snapshot fetch, or one not answered within 5000 ms (counted as failed), MUST be retried with the same backoff [D25].
- **FR-032**: Every snapshot and feed message MUST be validated without ever crashing the view [D26]:
  - feed `type` ∈ {`snapshot`, `update`}, other types ignored and logged;
  - `seq`: safe integer ≥ 0;
  - `entries`: list of at most 100;
  - `rank`: safe integer ≥ 1;
  - `user_id`: `^[A-Za-z0-9_-]{1,64}$`;
  - `pnl_pct`: string `^-?(0|[1-9][0-9]*)\.[0-9]{2}$`;
  - `standing`: an entry or empty.
  An invalid feed message MUST be dropped and logged, keeping the connection and state; an invalid snapshot counts as a failed fetch.
- **FR-033**: Each applied message MUST produce the new view state in one step; stale or invalid messages MUST cause no re-render. No client-side flush timer is added: the server already caps the rate at 2 messages per second [D27].
- **FR-034**: Rank movement: for each row and for the standing row, compare the user's rank in the previous applied state with the current one: better → ▲, worse → ▼, same → none, not present before → ▲. The indicator lasts until the next applied state; after a reconnect the base is the last state applied before the disconnect [D28].
- **FR-035**: Display [D29]:
  - columns Rank / User / PnL % / indicator; rows identified by user id;
  - PnL % shown as the server string with a sign (`+0.49%`, `-1.25%`, `0.00%`), coloured green / red / neutral, never converted to a binary number;
  - the current user's row highlighted; if outside the top, their standing pinned under the table after a separator;
  - empty standing → "You have not traded in this tournament yet"; no participants → "No participants yet";
  - the table is labelled "Leaderboard" for assistive technology; a status indicator announces `connecting` / `syncing` / `live` / `reconnecting`; when not `live` the last state stays visible, dimmed.

**Demo data**

- **FR-036**: With `TOURNAMENT_SEED_DEMO=1`, the system MUST seed `demo` directly (not via trades) with an injectable random source (unseeded in production, a fixed seed in tests): 30 bots `bot-01` … `bot-30` with equity in [9800, 10200] and 0–100 % of equity in positions split randomly between BTCUSDT and ETHUSDT at the start prices; and `demo-user` with no positions and equity 9950 (PnL % exactly −0.50). Bots never trade [D30].
- **FR-037**: The app MUST show the leaderboard for tournament `demo` as user `demo-user` [D30].

### Key Entities

- **Tournament**: a trading competition with a fixed id; holds its participants, cached leaderboard and version.
- **Participant**: a user with at least one accepted trade in a tournament; has cash and positions.
- **Trade**: a buy or sell of a quantity of one symbol at the current price, settled immediately; identified by a trade id.
- **Cash / Position**: USDT not in any position; quantity of one symbol held, never negative.
- **Current price**: the price quoted now for a symbol; fills trades and values positions.
- **Equity / PnL %**: cash plus positions at current prices; its change versus the starting deposit in percent.
- **Leaderboard**: all participants ordered by PnL %, with ranks and a version `seq`; the **Top** is its first N entries.
- **Standing**: one user's own rank and PnL %.
- **Idempotency record**: per (tournament, user, key): the normalised request and its stored domain outcome.
- **Feed connection**: a live subscription to one tournament, optionally tied to a user, with the last view sent to it.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: No sequence of trades can make cash or any position negative, and replaying any request with the same idempotency key any number of times executes it at most once (0 violations in tests).
- **SC-002**: The worked example holds end to end: buy 0.05 BTCUSDT at 97000 → cash `"5150"`; at 97970 the participant's PnL % reads `"0.49"`.
- **SC-003**: A trade or a new participant is reflected in the leaderboard snapshot and the live view within 500 ms of acceptance (one leaderboard tick).
- **SC-004**: Each live connection receives at most one message per 500 ms after its initial snapshot, even with 10 price changes per second and bursts of trades; a connection whose view did not change receives nothing.
- **SC-005**: After a connection loss, the view returns to `live` with state matching a fresh snapshot after the first successful reconnect; reconnect delays never exceed 12 s.
- **SC-006**: Every business rule (FR-001 – FR-037) and every rejection path (each error code, invalid input, refused connection, oversized message, invalid feed message, invalid configuration) is covered by at least one automated test, including the boundaries in Edge Cases.
- **SC-007**: All time- and randomness-dependent behaviour (price walk, leaderboard tick, rate-limit refill, backoff, 5 s stability, trade ids) is tested with controlled time and fixed randomness; no test waits on real time.
- **SC-008**: No money, price, quantity or PnL value is represented as a binary floating-point number anywhere in inputs, state, outputs or the view.
- **SC-009**: With demo seeding, a viewer sees at least one rank change (▲ / ▼) within 10 seconds of opening the app.

## Assumptions

- Single process, single instance; all state in memory and lost on restart; state changes complete without interleaving, so no locking is needed [A1, constitution III].
- Authentication is a stub (identity header for requests, `user_id` query parameter for the feed); one seam will be replaced by real authentication later. The feed identity can be claimed by anyone; this is a known weakness recorded in `threat-model.md` [A2, D19].
- Only BTCUSDT and ETHUSDT exist; prices exist from startup and never reach zero [A3].
- The view shows the top 20; the feed always sends the top 20, while the snapshot request may ask for up to 100 [A4].
- The leaderboard is public; any participant's rank and PnL % is not sensitive.
- The idempotency store grows without bound (no expiry); expiry, multiple instances, pub/sub and persistence are covered only in the plan's "Scaling notes" [D9, NFR].
- Where the code lives, sharing the existing rate limiter and backoff, and the development proxy are technical decisions for the plan [D1, D2, D23, D25].
- Constitution IV ("snapshot + deltas, resync on gap") is deliberately departed from in letter and kept in intent; see ADR-0001.

### Out of Scope

- Tournament lifecycle (create, start/end, prizes) and per-tournament starting deposits.
- Trade history, portfolio and positions endpoints beyond the trade response.
- Fees, short selling, leverage, limit orders.
- Real price feeds; symbols other than BTCUSDT and ETHUSDT.
- Persistence, multiple instances, real authentication.
- Bot trading after seeding.
