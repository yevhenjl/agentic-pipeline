# Data Model: Challenges and Achievements Engine

All types live in `backend/src/challenges/domain/` unless noted. Domain types are frozen dataclasses or enums; Pydantic is used only for config parsing and the HTTP boundary.

## Rule (`rules.py`)

| Field | Type | Rules |
|---|---|---|
| `id` | `str` | non-empty, unique across `RULES` |
| `kind` | `RuleKind` = `count` \| `sum_volume` \| `profit_streak` | unknown → startup error |
| `window` | `Window` = `day` \| `week` \| `None` | required for `count`, `sum_volume`; must be absent for `profit_streak` |
| `target` | `Decimal` | > 0; from `int` or `str`, `float` rejected; integral for `count` and `profit_streak` |

`parse_rules(raw)` raises `ValueError` (wrapping Pydantic errors) on any violation; the app calls it at startup (fail-fast, D12).

## TradeEvent (`events.py`)

Normalized, frozen domain event built from the validated `EventIn`.

| Field | Type | Rules |
|---|---|---|
| `event_id` | `str` | non-empty |
| `user_id` | `str` | non-empty |
| `type` | `str` | non-empty; only `trade_closed` affects progress |
| `pnl` | `Decimal` | any sign; ≤ 12 integer and ≤ 8 fractional digits (research R13) |
| `volume` | `Decimal` | > 0; ≤ 12 integer and ≤ 8 fractional digits (research R13) |
| `ts` | `datetime` | aware, converted to UTC; at the boundary only an ISO 8601 string with an offset (D16, research R4) |

Equality of two `TradeEvent`s is the dedup "same content" check (research R2).

## Window key (`windows.py`)

`window_key(ts, Window.DAY) -> "day:2026-12-02"`, `window_key(ts, Window.WEEK) -> "week:2026-W49"` (ISO year + ISO week, zero-padded).

## Engine state (`engine.py`, private)

| Store | Key | Value |
|---|---|---|
| `_seen` | `event_id` | `TradeEvent` |
| `_windows` | `(user_id, rule_id, window_key)` | `WindowProgress(value: Decimal, rewarded: bool)` |
| `_streaks` | `(user_id, rule_id)` | `StreakProgress(current: int, rewarded: bool)` |

## Engine outputs

- **Reward**: `rule_id: str`, `user_id: str`, `window_key: str | None` (None for streak), `event_id: str`.
- **Outcome**: `PROCESSED` | `IGNORED_TYPE` | `DUPLICATE` | `DUPLICATE_MISMATCH`.
- **ProcessResult**: `rewards: list[Reward]` (empty unless `PROCESSED`), `outcome: Outcome`.
- **ChallengeProgress**: `rule_id: str`, `progress: Decimal`, `target: Decimal`, `completed: bool`.

## State transitions

`process(event)`:

1. `event_id` in `_seen`: equal content → `DUPLICATE`; different content → `DUPLICATE_MISMATCH`. No state change.
2. Otherwise store in `_seen`.
3. `type != "trade_closed"` → `IGNORED_TYPE`.
4. For each rule, in config order:
   - `count`: `value += 1` in the window of `ts`.
   - `sum_volume`: `value += volume` in the window of `ts`.
   - `profit_streak`: `current = current + 1 if pnl > 0 else 0`.
   - If `not rewarded and value/current >= target`: set `rewarded = True`, emit `Reward`.
5. → `PROCESSED` with the emitted rewards.

`progress(user_id, now)` per rule:

- Window rule: state for `window_key(now, rule.window)`, or zero/not completed if absent.
- Streak: `progress = min(current, target)`, `completed = rewarded`; zero/false if absent.

## Rate limiter (`rate_limiter.py`)

- **State per key**: `tokens: float`, `updated_at: datetime`. A new key starts full.
- **`acquire(key, now) -> RateDecision(allowed: bool, retry_after_seconds: int)`**: refill, then take 1 token or deny with `retry_after = max(1, ceil((1 - tokens) / refill_per_second))`.

## Settings (`config.py`)

| Setting | Default |
|---|---|
| `future_tolerance` | 5 minutes |
| `rate_limit_capacity` | 100 |
| `rate_limit_refill_per_second` | 50 |
