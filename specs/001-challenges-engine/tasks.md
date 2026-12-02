---

description: "Task list for the challenges and achievements engine"
---

# Tasks: Challenges and Achievements Engine

**Input**: Design documents from `specs/001-challenges-engine/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/http-api.md, quickstart.md

**Tests**: Required. Constitution II (test-first on agreed seams) and SC-003/SC-004. Every test task comes before its implementation task, and its tests must be run and seen failing before the implementation starts. Tests only use the seams listed in plan.md → "Test seams".

**Organization**: Tasks are grouped by user story. US1 and US2 share `engine.py`, so they run sequentially.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story from spec.md (US1–US4)
- Paths are relative to the repository root; all code lives in `backend/`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization

- [X] T001 Create `backend/pyproject.toml` as a uv project (Python 3.12, `src/` layout, package `challenges`): runtime deps `fastapi`, `pydantic>=2`, `uvicorn`; dev deps `pytest`, `httpx`, `ruff`; `[tool.pytest.ini_options]` with `testpaths = ["tests"]`; `[tool.ruff]` with `target-version = "py312"` and lint rules `E,F,I,B,UP`. Run `uv sync`.
- [X] T002 Create empty package files `backend/src/challenges/__init__.py`, `backend/src/challenges/domain/__init__.py`, `backend/src/challenges/api/__init__.py` and test folders `backend/tests/unit/`, `backend/tests/api/`.
- [X] T003 Create `backend/tests/conftest.py` with fixtures: `fixed_now` (aware UTC `datetime(2026, 12, 2, 12, 0, tzinfo=UTC)`), a mutable `FakeClock` (callable returning its current time, with `advance(timedelta)`), and a `make_event(**overrides) -> TradeEvent` factory with sensible defaults (`type="trade_closed"`, `pnl=Decimal("1")`, `volume=Decimal("100")`, unique `event_id`).

**Checkpoint**: `uv run pytest -q` collects 0 tests without errors; `uv run ruff check .` is clean.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Window keys, rule config and the domain event that every story depends on.

**⚠️ CRITICAL**: No user story work starts until this phase is complete.

- [X] T004 [P] Write failing tests in `backend/tests/unit/test_windows.py` for `window_key` (research R6): day key; ISO week key; day rollover 23:59:59 → 00:00:00 UTC; Sunday 23:59:59 vs Monday 00:00:00 UTC; non-UTC offset input converted to UTC first; ISO year boundary (`2027-01-01` → `week:2026-W53`).
- [X] T005 [P] Write failing tests in `backend/tests/unit/test_rules.py` for `parse_rules` (FR-001, FR-002): the task's `RULES` parse; startup errors for unknown `kind`, missing `window` on `count`/`sum_volume`, `window` set on `profit_streak`, duplicate `id`, `float` target, non-positive target, non-integral target on `count`/`profit_streak`; `target` is a `Decimal`.
- [X] T006 [P] Implement `Rule`, `RuleKind`, `Window` and `parse_rules` in `backend/src/challenges/domain/rules.py` per data-model.md `Rule.id`, `Rule.kind`, `Rule.window`, `Rule.target` (Pydantic used only for parsing; returns a tuple of frozen `Rule`; raises `ValueError` on any violation). Make T005 pass.
- [X] T007 Implement `window_key(ts, window)` in `backend/src/challenges/domain/windows.py` per data-model.md "Window key" and research R6. Make T004 pass.
- [X] T008 [P] Implement the frozen dataclass `TradeEvent` in `backend/src/challenges/domain/events.py` per data-model.md `TradeEvent.event_id`, `TradeEvent.user_id`, `TradeEvent.type`, `TradeEvent.pnl`, `TradeEvent.volume`, `TradeEvent.ts`. Narrowing in this task: `__post_init__` only converts `ts` to UTC and raises `ValueError` on a naive `ts`. Boundary validation of the other fields belongs to `EventIn` (T028).
- [X] T009 Implement `backend/src/challenges/config.py`: `RULES` constant exactly as in the task file, `Settings` frozen dataclass per data-model.md "Settings" (`future_tolerance`, `rate_limit_capacity`, `rate_limit_refill_per_second`). Do not parse `RULES` at import time; `create_app` parses it (T024).

**Checkpoint**: `uv run pytest -q tests/unit/test_windows.py tests/unit/test_rules.py` green.

---

## Phase 3: User Story 1 - Earn rewards from closed trades (Priority: P1) 🎯 MVP

**Goal**: `ChallengeEngine.process` updates per-window counts, volumes and streaks and grants rewards exactly once per window, or once ever for the streak.

**Independent Test**: Feed event sequences into `ChallengeEngine(parse_rules(RULES)).process(...)` and assert `result.rewards` after each event; no HTTP.

### Tests for User Story 1 ⚠️ write first, see them fail

- [X] T010 [P] [US1] Write failing tests in `backend/tests/unit/test_engine_count.py`:
  - 10 trades in one UTC day → exactly one `daily_10_trades` reward with `window_key="day:…"` and the 10th `event_id`;
  - the 11th trade gives no duplicate;
  - 10 trades the next day → a new reward;
  - losing trades also count (FR-007);
  - 9 trades today + 1 late event with yesterday's `ts` do not complete today; a late event completes yesterday's window if yesterday had 9 (FR-004, FR-005);
  - an event of type other than `trade_closed` changes nothing and returns `Outcome.IGNORED_TYPE` (FR-006);
  - rewards from several rules on one event are all returned.
- [X] T011 [P] [US1] Write failing tests in `backend/tests/unit/test_engine_volume.py`:
  - volume 49 000 + 1 000 in one ISO week → reward (exactly at target);
  - 49 999.99 → no reward;
  - no duplicate after the target is reached;
  - a new ISO week starts from zero;
  - Sunday 23:59:59 vs Monday 00:00 lands in different weeks;
  - fractional volumes `"0.1"` × 10 sum exactly to `Decimal("1.0")` (SC-006).
- [X] T012 [P] [US1] Write failing tests in `backend/tests/unit/test_engine_streak.py`:
  - 3 profitable trades → reward with `window_key=None`;
  - a loss after 2 profits resets;
  - `pnl == 0` resets (FR-009);
  - after the reward, another 3-streak gives nothing (FR-011);
  - the streak follows arrival order even when `ts` goes backwards (D8);
  - streaks of different users are independent.

### Implementation for User Story 1

- [X] T013 [US1] Define `Reward`, `Outcome`, `ProcessResult`, `ChallengeProgress` (frozen dataclasses / enum) in `backend/src/challenges/domain/engine.py` per data-model.md "Engine outputs" (`Reward.window_key` is `None` for streak).
- [X] T014 [US1] Implement `ChallengeEngine.__init__(rules)` and `process(event)` in `backend/src/challenges/domain/engine.py` per data-model.md "Engine state" and "State transitions", steps 3–5:
  - `_windows` keyed by `(user_id, rule_id, window_key)`;
  - `_streaks` keyed by `(user_id, rule_id)`;
  - rules applied in config order;
  - no clock, no logging, no I/O.

  Make T010–T012 pass. Dedup (steps 1–2) is T016.

**Checkpoint**: US1 tests green; this is the MVP core.

---

## Phase 4: User Story 2 - Safe redelivery of events (Priority: P1)

**Goal**: Repeated `event_id` is a no-op; content mismatch is reported.

**Independent Test**: Process an event twice and compare state and outcome; no HTTP.

### Tests for User Story 2 ⚠️ write first, see them fail

- [X] T015 [US2] Write failing tests in `backend/tests/unit/test_engine_idempotency.py`:
  - the same event twice → second `Outcome.DUPLICATE`, no rewards, and the 10th trade delivered twice does not count twice (FR-014);
  - the same `event_id` with a different `pnl` → `DUPLICATE_MISMATCH`, no state change (FR-015);
  - `pnl` `"15.20"` vs `"15.2"` and `ts` with `+00:00` vs `+02:00` at the same instant → `DUPLICATE`, not a mismatch (research R2);
  - an ignored-type event redelivered → `DUPLICATE`;
  - dedup is global: the same `event_id` under another `user_id` → mismatch.

### Implementation for User Story 2

- [X] T016 [US2] Add the `_seen: dict[str, TradeEvent]` store and steps 1–2 of data-model.md "State transitions" to `ChallengeEngine.process` in `backend/src/challenges/domain/engine.py`. An ignored-type event is stored before the type check. Make T015 pass, and keep T010–T012 green.

**Checkpoint**: US1 + US2 green; the domain core is complete.

---

## Phase 5: User Story 3 - Trader views challenge progress (Priority: P2)

**Goal**: `GET /users/{id}/challenges` returns the current-window progress for the authenticated trader.

**Independent Test**: Process events through the engine, call the endpoint via `TestClient` with a fixed clock.

### Tests for User Story 3 ⚠️ write first, see them fail

- [X] T017 [P] [US3] Write failing tests in `backend/tests/unit/test_engine_progress.py` for `ChallengeEngine.progress(user_id, now)` (FR-023, FR-024, FR-026):
  - an unknown user gets all rules at zero, not completed, in config order;
  - 4 trades today → `count` progress 4;
  - completed yesterday with no trades today → 0, not completed;
  - weekly volume reflects the current ISO week only;
  - streak progress is capped at target and stays completed after a later loss.
- [X] T018 [P] [US3] Write failing tests in `backend/tests/api/test_get_challenges.py` against contracts/http-api.md "GET /users/{id}/challenges":
  - 200 with one entry per rule;
  - `progress` and `target` are JSON strings (e.g. `"12000"`, `"50000"`, FR-025);
  - `X-User-Id` ≠ `{id}` → 403 `{"code": "forbidden"}`;
  - missing `X-User-Id` → 401 `{"code": "unauthenticated"}` (FR-022);
  - an unknown user → 200 with zeros;
  - the current window follows the injected clock (advance `FakeClock` by one day → daily progress back to `"0"`).

### Implementation for User Story 3

- [X] T019 [US3] Implement `ChallengeEngine.progress(user_id, now) -> list[ChallengeProgress]` in `backend/src/challenges/domain/engine.py` per data-model.md "State transitions" → `progress`. Make T017 pass.
- [X] T020 [P] [US3] Implement auth stubs in `backend/src/challenges/api/deps.py` (research R12):
  - `get_current_user` reads the `X-User-Id` header and raises `ApiError(401, "unauthenticated")` if it is missing;
  - `get_current_caller` returns `"trading-system"`.
- [X] T021 [P] [US3] Implement `ApiError(status, code, detail)`, `ErrorOut`, `ChallengeOut` in `backend/src/challenges/api/schemas.py`. `progress` and `target` are rendered as `str` via `format(d, "f")` (research R10, FR-025).
- [X] T022 [US3] Implement `create_app(engine, clock, settings)` in `backend/src/challenges/api/app.py`:
  - an `ApiError` exception handler that returns `{code, detail}`, plus a `Retry-After` header when given;
  - `async def` route `GET /users/{user_id}/challenges` that returns 403 `forbidden` when the path id ≠ `get_current_user`, otherwise `engine.progress(user_id, clock())` mapped to `ChallengeOut`.

  Make T018 pass. The handler must have no `await` (plan → Request flow).
- [X] T023 [US3] Add an `app_client` fixture to `backend/tests/conftest.py` that builds `create_app` with a fresh engine, `FakeClock` and default `Settings`, and returns `(TestClient, engine, clock)`.
- [X] T024 [US3] Add a module-level default `app = create_app(ChallengeEngine(parse_rules(RULES)), lambda: datetime.now(UTC), Settings())` to `backend/src/challenges/api/app.py` for `uvicorn challenges.api.app:app` (quickstart.md). An invalid `RULES` fails at import, which is the fail-fast startup required by FR-002.

**Checkpoint**: US3 green; a trader can see progress.

---

## Phase 6: User Story 4 - Event submission over HTTP with abuse protection (Priority: P2)

**Goal**: `POST /events` with boundary validation, future check and token-bucket rate limiting.

**Independent Test**: Submit valid, malformed, future-dated and excessive events via `TestClient` with `FakeClock`.

### Tests for User Story 4 ⚠️ write first, see them fail

- [X] T025 [P] [US4] Write failing tests in `backend/tests/unit/test_rate_limiter.py` for `TokenBucketLimiter.acquire(key, now)` (research R8):
  - a new key starts full;
  - `capacity` acquires pass and the next is denied with `retry_after_seconds >= 1`;
  - after `advance(1 / refill)` one more passes;
  - refill is capped at capacity;
  - keys are independent;
  - `retry_after_seconds` is rounded up.
- [X] T026 [P] [US4] Write failing tests in `backend/tests/api/test_post_events.py` against contracts/http-api.md "POST /events". Responses:
  - a valid event → 200 `{"rewards": [], "duplicate": false}`;
  - the 10th event → reward JSON per contract;
  - a repeat → `duplicate: true`.

  Validation → 422 (FR-017):
  - `pnl` as a JSON number;
  - `volume` as a JSON number;
  - `"NaN"`, `"Infinity"`;
  - `volume` `"0"` and `"-1"`;
  - naive `ts`;
  - a missing field.

  Other paths:
  - an extra field is ignored;
  - `ts = now + 5 min` accepted, `now + 5 min + 1 s` → 400 `event_in_future`, then the same `event_id` with a valid `ts` is processed, not a duplicate (FR-018);
  - with capacity 2: a 3rd submission → 429 `rate_limited` with an integer `Retry-After` header, and after advancing the clock the same event is accepted, not a duplicate (FR-019);
  - duplicates consume tokens;
  - a 422 does not consume a token;
  - `caplog` contains a warning for `DUPLICATE_MISMATCH` and an info/warning for `IGNORED_TYPE` (FR-028).

### Implementation for User Story 4

- [X] T027 [P] [US4] Implement `TokenBucketLimiter(capacity, refill_per_second)` and `Acquire` in `backend/src/challenges/domain/rate_limiter.py` per data-model.md "Rate limiter". `now` is passed in. Make T025 pass.
- [X] T028 [US4] Add `EventIn` and `EventsResponse` / `RewardOut` to `backend/src/challenges/api/schemas.py`:
  - `EventIn` validates per data-model.md `TradeEvent.event_id`, `TradeEvent.user_id`, `TradeEvent.type`, `TradeEvent.pnl`, `TradeEvent.volume`, `TradeEvent.ts`;
  - narrowing at the boundary (research R3, R4): `pnl` and `volume` must be JSON `str` (`BeforeValidator`) and finite, `ts` is `AwareDatetime`, extra fields are ignored;
  - `EventIn.to_domain() -> TradeEvent`.
- [X] T029 [US4] Extend `create_app` in `backend/src/challenges/api/app.py` to `create_app(engine, limiter, clock, settings)` and add the `async def` route `POST /events`, following plan.md → "Request flow" steps 2–6:
  - limiter via `get_current_caller` → 429 `ApiError` with `Retry-After`;
  - future check against `settings.future_tolerance` → 400;
  - `engine.process`;
  - log `IGNORED_TYPE` (info) and `DUPLICATE_MISMATCH` (warning) with `logging.getLogger("challenges")`;
  - respond `EventsResponse`.

  Update the module-level `app` (T024) and the `app_client` fixture (T023) to pass `TokenBucketLimiter(settings.rate_limit_capacity, settings.rate_limit_refill_per_second)`; the fixture accepts `Settings` overrides. Make T026 pass, and keep T018 green.

**Checkpoint**: All four stories green.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T030 Map every FR-001–FR-028 and every rejection path (SC-004) to at least one test name and add any missing test in the matching file under `backend/tests/`. Rename tests that do not state the behaviour (CODING_STANDARDS "Tests").
- [X] T031 [P] Grep `backend/src` for `float(` and for float literals used with amounts; the only allowed floats are token counts and refill rates in `backend/src/challenges/domain/rate_limiter.py` and `backend/src/challenges/config.py` (constitution I). Confirm `backend/src/challenges/domain/` does not import `fastapi` or `logging`.
- [X] T032 Run quickstart.md: `uv run pytest -q`, `uv run ruff check .`, then start uvicorn and repeat the curl scenarios. Paste the output into the chat (CLAUDE.md stage 7).

---

## Dependencies & Execution Order

### Phase Dependencies

- Setup (T001–T003) → Foundational (T004–T009) → US1 → US2 → US3 → US4 → Polish.
- US1 and US2 both edit `engine.py`, so they run strictly in sequence.
- US3 needs the engine (US1). Its API part does not need US2, but runs after US2 to avoid editing `engine.py` concurrently.
- US4 needs the US3 app scaffold (T022, T023) and the engine's `ProcessResult.outcome` (T016).

### Within Each Story

- Tests are written first and run red, then the implementation turns them green.
- Domain before API. Within the API: schemas and deps, then `app.py`, then fixtures.

### Parallel Opportunities

- T004, T005 (tests) in parallel, then T006, T008 in parallel; T007 after T006 (imports `Window`).
- T010, T011, T012 in parallel (different test files).
- T017, T018 in parallel; T020, T021 in parallel.
- T025, T026 in parallel; T027 in parallel with T028.
- T031 alongside T030.

---

## Parallel Example: User Story 1

```bash
# Write the three failing test files together:
Task: "Count rule tests in backend/tests/unit/test_engine_count.py"
Task: "Volume rule tests in backend/tests/unit/test_engine_volume.py"
Task: "Streak rule tests in backend/tests/unit/test_engine_streak.py"
# Then T013 → T014 sequentially (same file).
```

## Parallel Example: User Story 4

```bash
Task: "Rate limiter tests in backend/tests/unit/test_rate_limiter.py"
Task: "POST /events tests in backend/tests/api/test_post_events.py"
# Then in parallel:
Task: "TokenBucketLimiter in backend/src/challenges/domain/rate_limiter.py"
Task: "EventIn schema in backend/src/challenges/api/schemas.py"
```

---

## Implementation Strategy

### MVP First

1. Phases 1–2 (setup, windows, rules).
2. Phase 3 (US1): the engine awards rewards. **Stop and validate.**
3. Phase 4 (US2): idempotency. The domain core is then complete and satisfies task requirements 1–2 and 4.

### Incremental Delivery

4. Phase 5 (US3): progress API (task requirement 3).
5. Phase 6 (US4): ingest endpoint and rate limiter (bonus requirement 5).
6. Phase 7: coverage audit and verify.

Commit after each task or logical group: `test(T-001): ...` for red tests, `feat(T-001): ...` for the implementation that turns them green.

---

## Phase 8: Convergence

- [X] T033 CRITICAL: Guarantee exact decimal arithmetic for amounts: `ChallengeEngine._apply_window` in `backend/src/challenges/domain/engine.py` currently rounds silently past 28 significant digits (`50000 + 1E-28` → `50000.000…0`). Write a failing test first, then either bound amount precision at the boundary in `backend/src/challenges/api/schemas.py` or trap `decimal.Inexact` in the engine with no partial state (no `_seen` entry, no progress change). Decision needed from the user on which approach and on any new error code. Per Constitution I, FR-013 (contradicts)
- [X] T034 Reject non-ISO timestamps in `EventIn.ts` in `backend/src/challenges/api/schemas.py`: accept only a JSON string in ISO 8601 with an explicit offset; unix timestamps as a number or numeric string → 422. Add the cases to `backend/tests/api/test_post_events.py` first. Per FR-017, D16, contracts/http-api.md POST /events (partial)
- [X] T035 Narrow the decimal string format for `EventIn.pnl` and `EventIn.volume` in `backend/src/challenges/api/schemas.py` to plain `-?digits(.digits)?` (no whitespace, underscores or exponent). Add 422 cases to `backend/tests/api/test_post_events.py` first. Per FR-017, research R3 (partial)
