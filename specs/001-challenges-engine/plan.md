# Implementation Plan: Challenges and Achievements Engine

**Branch**: `T-001-challenges-engine` | **Date**: 2026-12-02 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/001-challenges-engine/spec.md`; decisions in `.ai/tasks/T-001.decisions.md`.

## Summary

A backend service that awards challenge and achievement rewards from a stream of trading events. The core is a pure, in-memory `ChallengeEngine` (no clock, no I/O) that keeps per-(user, rule, window) progress, a per-(user, rule) profit streak and a global dedup map of `event_id` → normalized event. A thin FastAPI layer validates events at the boundary, applies a token-bucket limiter per authenticated caller, rejects future events using an injected clock, and serves `GET /users/{id}/challenges` for the current window. All amounts are `Decimal` from strings.

## Technical Context

**Language/Version**: Python 3.12

**Primary Dependencies**: FastAPI, Pydantic v2, uvicorn (run only). Dev: pytest, httpx (for `TestClient`), ruff.

**Storage**: In-memory (Python dicts inside the engine and limiter). Nothing persisted.

**Testing**: pytest; unit tests on the domain seams, API tests through FastAPI `TestClient` with an injected fixed clock and dependency overrides.

**Target Platform**: Linux/macOS server, single process, single instance.

**Project Type**: Web service (backend only).

**Performance Goals**: No explicit target. Processing is O(number of rules) per event with dict lookups; sufficient for the sandbox.

**Constraints**: No floats for amounts; time injected; no `sleep` in tests; no external infrastructure (constitution III).

**Scale/Scope**: 3 configured rules, 2 endpoints, unbounded in-memory state (see Scaling notes).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | How the plan complies | Status |
|---|---|---|
| I. Correct Money | `pnl`, `volume`, targets and progress are `Decimal`. The boundary accepts only JSON strings for `pnl` and `volume`, rejects non-finite values (`NaN`, `Infinity`); config targets reject `float`. Output is a string via `format(d, "f")`. No rounding anywhere (none is specified). | ✅ |
| II. Test-First on Agreed Seams | Seams listed below in "Test seams". Domain is pure: engine has no clock or I/O, limiter takes `now` as an argument. `tasks.md` must order tests before implementation. | ✅ |
| III. Simplicity | In-memory dicts only; no repository abstraction; Postgres/Redis/Kafka only in "Scaling notes". | ✅ |
| IV. Real-Time Discipline | Not applicable: no real-time feed in this feature. | N/A |
| V. Security Baseline | Identity from `get_current_user` / `get_current_caller` stubs, never from the body; Pydantic validation at the boundary; `event_id` is the idempotency key; `POST /events` rate-limited. Not T3, so no OWASP review. | ✅ |

**Post-design re-check (after Phase 1)**: still ✅. One refinement of the task wording is recorded in research R1 (`process` returns a result object that contains the reward list); it does not violate any principle.

## Test seams

Agreed seams (constitution II). Tests target only these:

1. `window_key(ts: datetime, window: Window) -> str` — UTC day / ISO week keys.
2. `parse_rules(raw: Sequence[Mapping]) -> tuple[Rule, ...]` — config validation, fail-fast.
3. `ChallengeEngine(rules)` with:
   - `process(event: TradeEvent) -> ProcessResult` (`rewards: list[Reward]`, `outcome: Outcome`)
   - `progress(user_id: str, now: datetime) -> list[ChallengeProgress]`
4. `TokenBucketLimiter(capacity, refill_per_second).acquire(key: str, now: datetime) -> Acquire` (`allowed: bool`, `retry_after_seconds: int`).
5. HTTP: `create_app(engine, limiter, clock, settings)` exercised with `TestClient`; auth stubs replaced via `app.dependency_overrides`.

## Request flow (`POST /events`)

1. Pydantic validates the body → 422 on schema errors (no token consumed, nothing remembered).
2. `get_current_caller` → caller id.
3. `limiter.acquire(caller, clock())` → 429 `rate_limited` + `Retry-After` if denied.
4. Future check: `event.ts > clock() + future_tolerance` → 400 `event_in_future`.
5. `engine.process(event)` → `ProcessResult`; the API layer logs `IGNORED_TYPE` and `DUPLICATE_MISMATCH` outcomes.
6. 200 `{rewards, duplicate}`.

Handlers are `async def` with no `await` between reading and writing engine or limiter state, so all mutations run serialized on the event loop (no lock; CODING_STANDARDS race rule). Sync `def` handlers are forbidden here because they run in a threadpool.

## Project Structure

### Documentation (this feature)

```text
specs/001-challenges-engine/
├── plan.md              # This file
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/
│   └── http-api.md      # Phase 1
└── tasks.md             # /speckit-tasks (not created here)
```

### Source Code (repository root)

```text
backend/
├── pyproject.toml               # uv project, ruff + pytest config
├── src/challenges/
│   ├── __init__.py
│   ├── config.py                # RULES constant, Settings (future tolerance, bucket params)
│   ├── domain/
│   │   ├── __init__.py
│   │   ├── rules.py             # Rule, RuleKind, Window, parse_rules
│   │   ├── windows.py           # window_key
│   │   ├── events.py            # TradeEvent (normalized, frozen)
│   │   ├── engine.py            # ChallengeEngine, Reward, ProcessResult, Outcome, ChallengeProgress
│   │   └── rate_limiter.py      # TokenBucketLimiter, Acquire
│   └── api/
│       ├── __init__.py
│       ├── app.py               # create_app factory, routes, error handler
│       ├── schemas.py           # EventIn, EventsResponse, ChallengeOut, ErrorOut
│       └── deps.py              # get_current_user, get_current_caller (stubs)
└── tests/
    ├── conftest.py              # fixed clock, factories, TestClient fixture
    ├── unit/
    │   ├── test_windows.py
    │   ├── test_rules.py
    │   ├── test_engine_count.py
    │   ├── test_engine_volume.py
    │   ├── test_engine_streak.py
    │   ├── test_engine_idempotency.py
    │   ├── test_engine_progress.py
    │   └── test_rate_limiter.py
    └── api/
        ├── test_post_events.py
        └── test_get_challenges.py
```

**Structure Decision**: Single `backend/` project with a `src/` layout, split into `domain/` (pure, no FastAPI imports) and `api/` (edge). There is no frontend in this feature.

## Scaling notes

Not built. Recorded per constitution III.

- **Persistence (PostgreSQL)**: tables `window_progress(user_id, rule_id, window_key, value numeric, rewarded bool, PK(user_id, rule_id, window_key))`, `streaks(user_id, rule_id, current int, rewarded bool)`, `rewards(... UNIQUE(user_id, rule_id, window_key))`. The unique constraint makes "exactly once per window" hold under concurrency. `numeric` keeps amounts exact.
- **Dedup across instances**: `processed_events(event_id PK, fingerprint)` inserted in the same transaction as the progress update (`INSERT ... ON CONFLICT DO NOTHING`), or Redis `SET NX` with a TTL as a fast path. TTL and a lateness horizon bound memory (D3, D13 would need revisiting).
- **Ingestion (Kafka)**: partition by `user_id` to guarantee per-user ordering, which makes assumption A1 true by construction. The consumer commits offsets after the DB transaction, so redeliveries are absorbed by dedup.
- **Rate limiting across instances**: token bucket in Redis (Lua script, atomic refill and take), keyed by caller.
- **Window eviction**: drop window state older than N weeks once a lateness horizon is agreed.
- **Reward fan-out**: transactional outbox → notifications to the mini apps.
- **Read path**: `GET /challenges` reads current-window rows by PK; cache is unnecessary at this scale.

## Complexity Tracking

No constitution violations; nothing to justify.

## Unresolved questions

1. Is R1 OK (`process` returns `ProcessResult{rewards, outcome}` instead of a bare `list[Reward]`)?
2. Is R5 OK (non-`trade_closed` events still need all fields, including `pnl` and `volume`)?
3. Is R7 OK (a future-dated event still consumes a rate-limit token, because the limiter runs first)?
4. Is R12 OK (the user stub reads an `X-User-Id` header; a missing header → `401 {"code": "unauthenticated"}`, a code not listed in the spec)?
