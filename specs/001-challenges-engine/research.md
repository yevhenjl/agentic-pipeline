# Research: Challenges and Achievements Engine

No `NEEDS CLARIFICATION` items in Technical Context: the stack is fixed by `CLAUDE.md`, and behaviour by `spec.md` and `.ai/tasks/T-001.decisions.md`. This file records design choices made during planning.

## R1. Shape of `process` result

- **Decision**: `process(event) -> ProcessResult(rewards: list[Reward], outcome: Outcome)`, where `Outcome ∈ {PROCESSED, IGNORED_TYPE, DUPLICATE, DUPLICATE_MISMATCH}`.
- **Rationale**: the API needs a `duplicate` flag (D15), and logging must happen at the edge to keep the domain I/O-free (constitution II). The reward list required by the task is `result.rewards`.
- **Alternatives**: a bare `list[Reward]` plus a separate `engine.is_seen(id)` call before processing (two calls per event, easy to misuse); logging inside the engine (I/O in domain).

## R2. Dedup fingerprint

- **Decision**: store `event_id → TradeEvent` (frozen, normalized) and compare by equality instead of hashing.
- **Rationale**: `Decimal("15.20") == Decimal("15.2")` and aware datetimes compare by instant, so equality already gives the normalized comparison D14 asks for. A stored hash adds nothing in memory.
- **Alternatives**: SHA-256 over canonical JSON (needs canonical formatting rules; no benefit in-process).

## R3. Strict decimal strings at the boundary

> Superseded by R13 (bounded plain-decimal format); the JSON-string requirement still holds.

- **Decision**: `pnl` and `volume` are `Annotated[Decimal, BeforeValidator(require_str)]`, where `require_str` rejects anything not a `str`; afterwards the value must be finite (`NaN`, `sNaN`, `Infinity` → 422). `volume > 0`.
- **Rationale**: Pydantic lax mode accepts JSON numbers for `Decimal`, which would let floats in (D16). `Decimal("NaN")` parses, so a finiteness check is needed.
- **Alternatives**: Pydantic strict mode on the whole model (also affects `ts` parsing and is less explicit).

## R4. Timestamp

- **Decision**: `ts: AwareDatetime` (Pydantic) behind a `BeforeValidator` that accepts only a JSON string parsed with `datetime.fromisoformat` (unix timestamps as number or string → 422, convergence F2); normalized to UTC in the domain `TradeEvent`.
- **Rationale**: D16 requires a timezone; UTC windows (D1).

## R5. Non-`trade_closed` events

- **Decision**: the same schema for all types: every field is required; `type` is any non-empty string. The engine returns `IGNORED_TYPE` for anything but `trade_closed`.
- **Rationale**: FR-017 says "all fields required"; one schema is simpler. If other types turn out to lack `pnl`/`volume`, the schema becomes a discriminated union later.
- **Alternatives**: make `pnl`/`volume` optional for non-trade types (more validation branches, no current need).

## R6. Window keys

- **Decision**: `day:YYYY-MM-DD`, `week:YYYY-Www` from `ts.astimezone(UTC).isocalendar()` (ISO year, not calendar year, so 2027-01-01 can fall into `week:2026-W53`).
- **Rationale**: D1, ISO week year boundary is a known trap and gets a test.

## R7. Order of checks in `POST /events`

- **Decision**: schema (422) → caller → limiter (429) → future check (400) → engine.
- **Rationale**: D24 says the limiter runs before processing, so duplicates consume tokens; putting it before the future check also stops a client from flooding future-dated events for free. Schema errors do not consume tokens because FastAPI validates the body before the handler runs.
- **Alternatives**: future check before the limiter (cheap rejects not counted, but allows unlimited invalid traffic).

## R8. Token bucket

- **Decision**: per-key state `tokens: float` and `updated_at: datetime`. Refill = `min(capacity, tokens + elapsed_seconds * refill_per_second)`; take 1 if `tokens >= 1`; else `retry_after = ceil((1 - tokens) / refill_per_second)`, minimum 1.
- **Rationale**: tokens are not money, so float is allowed (constitution I covers money, prices, quantities). `now` is passed in, so tests control time.
- **Alternatives**: fixed window counter (bursty at boundaries); sliding log (memory per request).

## R9. Concurrency model

- **Decision**: `async def` handlers, no `await` inside the critical section, no lock.
- **Rationale**: single process and single event loop (A2); sync handlers would run in a threadpool and race on the dicts.

## R10. Number formatting in responses

- **Decision**: `format(value, "f")` (no exponent, scale preserved, no rounding); counts and streaks are ints rendered as strings; targets come from config as `Decimal`.
- **Rationale**: D20, constitution I (no rounding unless specified).

## R11. Clock

- **Decision**: one `Clock = Callable[[], datetime]` returning aware UTC, passed to `create_app`; default `lambda: datetime.now(UTC)`.
- **Rationale**: CODING_STANDARDS hard rule "time is injected"; one clock serves the future check, the limiter and the current-window lookup.

## R12. Auth stubs

- **Decision**: `get_current_user()` reads the `X-User-Id` header (stub; missing → 401); `get_current_caller()` returns the constant `"trading-system"`. Both are single FastAPI dependencies replaced in tests via `dependency_overrides`.
- **Rationale**: CODING_STANDARDS: isolate the stub in one dependency. A header is needed to test the 403 path end to end.
- **Alternatives**: a constant user stub (403 path testable only via overrides).

## R13. Amount precision bound (convergence F1, decided by the user: option a)

- **Decision**: `pnl` and `volume` must match `^-?\d{1,12}(\.\d{1,8})?$` (`volume` additionally > 0); otherwise 422. Replaces the looser parsing of R3.
- **Rationale**: the default decimal context keeps 28 significant digits; with ≤ 12 integer and ≤ 8 fractional digits a window sum stays exact up to 10^20 (10^8 maximum-size trades), so engine arithmetic never rounds (constitution I).
- **Alternatives**: trap `decimal.Inexact` in the engine (needs rollback of `_seen` and a new 400 code); 18 integer digits (sums overflow 28 digits after a few trades).
