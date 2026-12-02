"""Challenge engine: pure in-memory reward logic (no clock, no I/O)."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from enum import StrEnum

from challenges.domain.events import TRADE_CLOSED, TradeEvent
from challenges.domain.rules import Rule, RuleKind
from challenges.domain.windows import window_key


@dataclass(frozen=True, slots=True)
class Reward:
    rule_id: str
    user_id: str
    window_key: str | None  # None for profit_streak (awarded once ever)
    event_id: str


class Outcome(StrEnum):
    PROCESSED = "processed"
    IGNORED_TYPE = "ignored_type"
    DUPLICATE = "duplicate"
    DUPLICATE_MISMATCH = "duplicate_mismatch"


@dataclass(frozen=True, slots=True)
class ProcessResult:
    outcome: Outcome
    rewards: list[Reward] = field(default_factory=list)


@dataclass(frozen=True, slots=True)
class ChallengeProgress:
    rule_id: str
    progress: Decimal
    target: Decimal
    completed: bool


@dataclass(slots=True)
class _WindowProgress:
    value: Decimal = Decimal(0)
    rewarded: bool = False


@dataclass(slots=True)
class _StreakProgress:
    current: int = 0
    rewarded: bool = False


class ChallengeEngine:
    """Keeps progress per (user, rule, window) and per (user, streak rule).

    All state changes happen synchronously inside `process`; callers must not
    interleave awaits with it (plan: Request flow).
    """

    def __init__(self, rules: Sequence[Rule]) -> None:
        self._rules = tuple(rules)
        self._windows: dict[tuple[str, str, str], _WindowProgress] = {}
        self._streaks: dict[tuple[str, str], _StreakProgress] = {}
        # Global (not per-user) dedup: event_id -> normalized event (D13, research R2).
        self._seen: dict[str, TradeEvent] = {}

    def process(self, event: TradeEvent) -> ProcessResult:
        known = self._seen.get(event.event_id)
        if known is not None:
            # Equality compares Decimals by value and datetimes by instant (D14).
            outcome = Outcome.DUPLICATE if known == event else Outcome.DUPLICATE_MISMATCH
            return ProcessResult(outcome)
        self._seen[event.event_id] = event
        if event.type != TRADE_CLOSED:
            return ProcessResult(Outcome.IGNORED_TYPE)
        rewards = [
            reward for rule in self._rules if (reward := self._apply(rule, event)) is not None
        ]
        return ProcessResult(Outcome.PROCESSED, rewards)

    def progress(self, user_id: str, now: datetime) -> list[ChallengeProgress]:
        """Progress per rule; window rules report the window containing `now` (D19)."""
        return [self._progress_for(rule, user_id, now) for rule in self._rules]

    def _progress_for(self, rule: Rule, user_id: str, now: datetime) -> ChallengeProgress:
        if rule.kind is RuleKind.PROFIT_STREAK:
            streak = self._streaks.get((user_id, rule.id), _StreakProgress())
            shown = min(Decimal(streak.current), rule.target)
            return ChallengeProgress(rule.id, shown, rule.target, streak.rewarded)
        key = _window_key_for(rule, now)
        window = self._windows.get((user_id, rule.id, key), _WindowProgress())
        return ChallengeProgress(rule.id, window.value, rule.target, window.rewarded)

    def _apply(self, rule: Rule, event: TradeEvent) -> Reward | None:
        if rule.kind is RuleKind.PROFIT_STREAK:
            return self._apply_streak(rule, event)
        return self._apply_window(rule, event)

    def _apply_window(self, rule: Rule, event: TradeEvent) -> Reward | None:
        key = _window_key_for(rule, event.ts)
        state = self._windows.setdefault((event.user_id, rule.id, key), _WindowProgress())
        state.value += Decimal(1) if rule.kind is RuleKind.COUNT else event.volume
        if state.rewarded or state.value < rule.target:
            return None
        state.rewarded = True
        return Reward(rule.id, event.user_id, key, event.event_id)

    def _apply_streak(self, rule: Rule, event: TradeEvent) -> Reward | None:
        state = self._streaks.setdefault((event.user_id, rule.id), _StreakProgress())
        state.current = state.current + 1 if event.pnl > 0 else 0
        if state.rewarded or state.current < rule.target:
            return None
        state.rewarded = True
        return Reward(rule.id, event.user_id, None, event.event_id)


def _window_key_for(rule: Rule, ts: datetime) -> str:
    # parse_rules guarantees a window for windowed kinds; check explicitly, not with
    # `assert`, so the guard survives `python -O` (review S1).
    if rule.window is None:
        raise ValueError(f"rule {rule.id} of kind {rule.kind} has no window")
    return window_key(ts, rule.window)
