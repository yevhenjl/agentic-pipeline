# Feature Specification: Challenges and Achievements Engine

**Feature Branch**: `T-001-challenges-engine`

**Created**: 2026-12-02

**Status**: Draft

**Input**: User description: "T-001 Challenges and achievements engine (backend): award rewards to traders from a stream of trading events according to configurable rules. Sources: `.ai/tasks/T-001-challenges-engine.md`, `.ai/tasks/T-001.decisions.md`."

Decision IDs in brackets (e.g. [D7]) refer to `.ai/tasks/T-001.decisions.md`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Earn rewards from closed trades (Priority: P1)

The trading system reports every closed trade of a trader. The engine updates the trader's progress on every configured challenge and grants a reward the moment a challenge is completed: at most once per day or per week for window challenges, and once ever for the profit-streak achievement.

**Why this priority**: This is the core value of the Challenges and Achievements mini apps; without it nothing else matters.

**Independent Test**: Feed a sequence of trade events for one trader and check the list of granted rewards after each event, with no API or rate limiting involved.

**Acceptance Scenarios**:

1. **Given** a trader with 9 closed trades today, **When** the 10th trade of the same UTC day is processed, **Then** exactly one `daily_10_trades` reward for that day is granted.
2. **Given** a trader who already earned `daily_10_trades` today, **When** the 11th trade of the same day is processed, **Then** no further reward is granted.
3. **Given** a trader who earned `daily_10_trades` yesterday, **When** 10 trades are closed today, **Then** a new reward for today is granted.
4. **Given** a trader with a total traded volume of 49 000 this ISO week, **When** a trade with volume 1 000 is processed, **Then** the `weekly_volume_50k` reward for that week is granted (exactly reaching the target counts).
5. **Given** a trader with 2 profitable trades in a row, **When** a third profitable trade (profit > 0) is processed, **Then** the `streak_3_profit` reward is granted.
6. **Given** a trader with 2 profitable trades in a row, **When** a losing trade or a break-even trade (profit = 0) is processed, **Then** the streak resets to 0 and no reward is granted.
7. **Given** a trader who already earned `streak_3_profit`, **When** they make another streak of 3 profitable trades, **Then** no further reward is granted.
8. **Given** a trade closed at 23:59 UTC yesterday that arrives after midnight, **When** it is processed, **Then** it counts toward yesterday's daily window (and this week's or last week's window per its own time), and may grant yesterday's reward.

---

### User Story 2 - Safe redelivery of events (Priority: P1)

The trading system may deliver the same event more than once (retries, at-least-once delivery). A redelivered event must never change progress or grant a reward twice.

**Why this priority**: Without it, retries inflate progress and duplicate rewards, which is equivalent to double spending.

**Independent Test**: Process an event, then process the same event again, and compare state and outputs.

**Acceptance Scenarios**:

1. **Given** an event that was already processed, **When** the same event (same event ID) is delivered again, **Then** progress is unchanged, no reward is granted, and the response marks it as a duplicate.
2. **Given** an event that was already processed, **When** an event with the same event ID but different content arrives, **Then** it has no effect, is reported as a duplicate, and a warning is logged.
3. **Given** an event whose amounts differ only in formatting (e.g. `"15.20"` vs `"15.2"`), **When** it is redelivered, **Then** it is treated as an identical duplicate without a warning.
4. **Given** an event of a type other than closed trade, **When** it is delivered once and then again, **Then** both deliveries have no effect on progress; the first is logged as ignored and the second is reported as a duplicate.

---

### User Story 3 - Trader views challenge progress (Priority: P2)

A trader opens the Challenges mini app and sees, for every configured challenge, current progress, target and whether it is completed.

**Why this priority**: Makes the engine visible to traders; depends on Story 1 producing progress.

**Independent Test**: Process a few events for a trader, then request that trader's progress at a fixed "now".

**Acceptance Scenarios**:

1. **Given** a trader with 4 trades today and volume 12 000 this week, **When** they request their progress, **Then** they see one entry per rule: `daily_10_trades` progress "4" of "10" not completed, `weekly_volume_50k` progress "12000" of "50000" not completed, and the streak rule with its current streak.
2. **Given** a trader who completed `daily_10_trades` yesterday and has no trades today, **When** they request their progress, **Then** that rule shows progress "0" and not completed.
3. **Given** a trader who earned the streak achievement and later had a losing trade, **When** they request their progress, **Then** the streak rule still shows completed, and progress shows the current streak capped at the target.
4. **Given** a trader with no events at all, **When** they request their progress, **Then** they receive every rule with zero progress (not an error).
5. **Given** an authenticated trader A, **When** A requests the progress of trader B, **Then** the request is refused as forbidden.
6. **Given** a request without an authenticated trader, **When** progress is requested, **Then** it is refused as unauthenticated.

---

### User Story 4 - Event submission over HTTP with abuse protection (Priority: P2)

The trading system submits events to the engine over HTTP. Malformed events and events from the future are rejected; submissions are rate-limited per authenticated caller.

**Why this priority**: Makes the engine usable as a service and meets the security baseline for write operations.

**Independent Test**: Submit valid, malformed, future-dated and excessive events and check responses, with time controlled by the test.

**Acceptance Scenarios**:

1. **Given** a valid event, **When** it is submitted, **Then** the response is success with the list of granted rewards and `duplicate: false`.
2. **Given** an event with a money field given as a JSON number instead of a string, a timestamp without a timezone, a missing field, or a non-positive volume, **When** it is submitted, **Then** it is rejected as invalid input and has no effect.
3. **Given** an event whose time is more than 5 minutes after the current time, **When** it is submitted, **Then** it is rejected with code `event_in_future` and is not remembered, so a later corrected delivery with the same ID is processed normally.
4. **Given** a caller who has used up their submission allowance, **When** they submit another event, **Then** it is rejected with code `rate_limited` and a retry-after hint, and the event is not remembered, so a later retry is processed normally.
5. **Given** a caller whose allowance has refilled with time, **When** they submit again, **Then** the submission is accepted.

---

### Edge Cases

- Exactly-at-target volume (`50000`) completes the volume challenge [D6].
- Break-even trade (profit exactly 0) resets the streak [D7].
- Window boundaries: a trade at Sunday 23:59:59 UTC counts toward that ISO week; one at Monday 00:00:00 UTC counts toward the next; day rollover at 00:00:00 UTC [D1].
- Late event for a past window that was not yet completed completes that past window and grants its reward [D2, D3].
- Events arriving out of time order: streak is evaluated in arrival order [D8].
- Unknown event type: ignored, logged, never fails [D4].
- Same event ID, different content: no effect, warning logged [D14].
- Progress request without an authenticated trader is refused as unauthenticated [plan R12].
- Amount with more than 12 integer digits or more than 8 fractional digits is rejected as invalid input, so window sums stay exact (no silent rounding) [convergence F1].
- Rejected events (invalid, future, rate-limited) are not remembered as seen [D17, D24].
- Duplicate submissions still consume rate-limit allowance [D24].
- Invalid rule configuration (unknown rule kind, missing window for a window rule, duplicate rule ID) prevents the service from starting [D12].

## Requirements *(mandatory)*

### Functional Requirements

**Rules and progress**

- **FR-001**: Rules MUST be defined in configuration, not hard-coded. Supported kinds: `count` (number of closed trades in a window), `sum_volume` (total traded volume in a window), `profit_streak` (consecutive profitable trades, no window) [task].
- **FR-002**: The system MUST refuse to start if the rule configuration is invalid [D12]. Rules are not reloaded at runtime. Invalid means any of:
  - Shape: unknown kind; missing window for `count` / `sum_volume`; a window on `profit_streak`; duplicate rule ID; unknown configuration keys.
  - Target value: not positive; not an integer for `count` / `profit_streak`.
  - Format: window other than `day` / `week`; empty rule ID; target that is not a finite number (`NaN`, `Infinity`). A target MUST be a JSON-style integer or a string in strict form [D27]: for `count` / `profit_streak` only digits (`[0-9]+`, so `"10.0"` is refused); for `sum_volume` a plain decimal `[0-9]+(\.[0-9]+)?`. A float, a boolean, whitespace, underscores, exponents and signs are refused.
- **FR-003**: Windows MUST be UTC calendar days and ISO weeks starting Monday 00:00 UTC [D1].
- **FR-004**: An event MUST be attributed to the window containing its own event time, not the time it is received; progress is tracked per trader, rule and window [D2].
- **FR-005**: Events MUST be accepted regardless of how far in the past their time lies [D3].
- **FR-006**: Only closed-trade events MUST affect progress; other event types MUST be ignored and logged without failing [D4].
- **FR-007**: `count` MUST count every closed trade regardless of profit sign or volume [D5].
- **FR-008**: `sum_volume` MUST add the trade volume; the rule is completed when progress is greater than or equal to the target [D6].
- **FR-009**: `profit_streak` MUST increase on a trade with profit > 0 and reset to 0 on a trade with profit ≤ 0, evaluated in arrival order [D7, D8].
- **FR-010**: A window rule MUST grant at most one reward per trader per window; the reward is granted by the event that first reaches the target [D10].
- **FR-011**: The streak rule MUST grant at most one reward per trader, ever; once granted, it stays completed even if the streak later resets [D9].
- **FR-012**: Processing an event MUST return the list of rewards it granted; each reward identifies the rule, the trader, the window (none for streak) and the triggering event [D11].
- **FR-013**: All money and volume amounts MUST be handled with exact decimal arithmetic; no binary floating-point values anywhere, including rule targets [D6, constitution I].

**Idempotency**

- **FR-014**: The system MUST remember every accepted event ID (across all traders) and MUST make a repeated delivery of a known event ID a no-op that grants nothing [D13].
- **FR-015**: A repeated event ID with different content MUST also be a no-op and MUST log a warning; content is compared after normalisation, so formatting-only differences in amounts are not a mismatch [D14].

**Event submission**

- **FR-016**: The system MUST accept events over an HTTP submission endpoint (`POST /events`) and respond with the granted rewards and a `duplicate` flag; a duplicate receives a success response with no rewards and `duplicate: true` [D15].
- **FR-017**: The system MUST validate every submitted event at the boundary: all fields required; `event_id`, `user_id` and `type` non-empty strings [D25]; profit and volume as plain decimal strings matching `-?digits(.digits)?` with at most 12 integer digits and at most 8 fractional digits (JSON numbers, whitespace, underscores, exponents rejected); event time in ISO 8601 extended form `YYYY-MM-DDTHH:MM:SS[.f{1,6}]` with an explicit offset `Z` or `±HH:MM` (basic/compact form such as `20261202T100000Z` rejected), and representable in UTC (a time that overflows on conversion to UTC is invalid input, never a server error) [D28]; volume > 0; unknown extra fields are ignored. Invalid events MUST be rejected as invalid input [D16].
- **FR-018**: The system MUST reject events whose time is more than a configured tolerance (default 5 minutes) after the current time with error code `event_in_future`, and MUST NOT remember them as seen [D17]. The tolerance is read from `CHALLENGES_FUTURE_TOLERANCE_SECONDS` (integer ≥ 0) [D26].
- **FR-019**: Event submissions MUST be rate-limited per authenticated caller with a token bucket whose capacity and refill rate are configurable (`CHALLENGES_RATE_LIMIT_CAPACITY`, integer ≥ 1; `CHALLENGES_RATE_LIMIT_REFILL_PER_SECOND`, finite number > 0) [D26]; when exhausted, the system MUST reject with error code `rate_limited` and a retry-after hint, MUST NOT remember the event, and duplicates MUST consume allowance too [D23, D24].
- **FR-020**: The caller identity for rate limiting MUST come from authentication, never from the event body [D23].

**Progress view**

- **FR-021**: The system MUST expose `GET /users/{id}/challenges` returning, for every configured rule, `rule_id`, `progress`, `target`, `completed` [task, D18].
- **FR-022**: A trader MUST only be able to view their own progress; the identity comes from authentication, and a request for another trader MUST be refused with error code `forbidden`; a request without an authenticated trader MUST be refused with error code `unauthenticated` [D18, plan R12].
- **FR-023**: For window rules, the view MUST show the window that contains the current time (today UTC, current ISO week); a window without events shows progress "0", not completed [D19].
- **FR-024**: For the streak rule, the view MUST show progress as the current streak capped at the target, and completed once ever earned [D9].
- **FR-025**: `progress` and `target` MUST be decimal strings for every rule [D20].
- **FR-026**: A trader with no events MUST get every rule with zero progress, not a "not found" error [D21].

**Errors and logging**

- **FR-027**: Business-rule rejections MUST return a machine-readable body `{code, detail}` with codes `event_in_future` (bad request), `unauthenticated` (unauthenticated), `forbidden` (forbidden), `rate_limited` (too many requests); schema validation errors use the standard invalid-input response [D22].
- **FR-028**: Ignored event types and content-mismatch duplicates MUST be logged and MUST NOT cause failures [D4, D14].

### Key Entities

- **Event**: a fact from the trading system. Attributes: event ID (unique), trader ID, type, profit (signed decimal), volume (positive decimal), event time (with timezone).
- **Rule**: a configured challenge. Attributes: rule ID, kind (`count` / `sum_volume` / `profit_streak`), window (`day` / `week`, none for streak), target (decimal).
- **Window**: a UTC day or ISO week identified by a key such as `day:2026-12-02` or `week:2026-W49`.
- **Progress**: per trader, rule and window (or per trader and rule for streak): accumulated value and whether the reward was granted.
- **Reward**: a grant of a rule to a trader for a window (or once ever for streak), linked to the triggering event.
- **Caller**: the authenticated party submitting events; owns a rate-limit allowance.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For any sequence of events, each trader receives at most one reward per window rule per window and at most one streak reward in total (0 duplicate rewards in tests).
- **SC-002**: Redelivering any already-processed event any number of times changes no progress and grants no rewards (verified for duplicates with identical and with differing content).
- **SC-003**: The four required scenarios pass: 10 trades → reward; 11th trade → no duplicate; repeated event → no effect; losing trade → streak reset.
- **SC-004**: Every business rule (FR-001 – FR-028) and every rejection path (invalid input, future event, unauthenticated, forbidden, rate-limited, invalid configuration) is covered by at least one automated test, including the boundaries listed in Edge Cases.
- **SC-005**: All time-dependent behaviour (windows, future check, rate-limit refill) is verified with controlled time; no test waits on real time.
- **SC-006**: No amount anywhere in inputs, state or outputs is represented as a binary floating-point number; a volume total of many fractional trades (e.g. 0.1 × 10) equals the exact expected value.

## Assumptions

- The trading system delivers the events of a single trader in order; streak correctness relies on this [A1].
- The service runs as a single instance with all state in memory; state is lost on restart [A2, constitution III].
- Authentication is a stub for now: one seam identifies the trader for the progress view and one identifies the caller for submissions; both will be replaced by real authentication later [A3].
- Profit may be negative, zero or positive; volume is strictly positive [A4].
- Any trader ID is accepted; traders are not pre-registered [A5].
- The event-ID memory and per-window state grow without bound; eviction, lateness horizon and multi-instance operation are out of scope and discussed only as scaling notes.

### Out of Scope

- Persistent storage, distributed cache or message broker (scaling notes only).
- Window history and a reward history/registry view.
- Runtime reload of rules.
- Real authentication.
- Frontend.
