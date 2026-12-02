from datetime import timedelta
from decimal import Decimal

import pytest

from challenges.domain.engine import ChallengeEngine, ChallengeProgress
from challenges.domain.rules import Rule, RuleKind

RULE_IDS = ["daily_10_trades", "weekly_volume_50k", "streak_3_profit"]


def _by_rule(progress: list[ChallengeProgress]) -> dict[str, ChallengeProgress]:
    return {p.rule_id: p for p in progress}


def test_unknown_user_gets_every_rule_at_zero_in_config_order(engine, fixed_now) -> None:
    progress = engine.progress("nobody", fixed_now)
    assert [p.rule_id for p in progress] == RULE_IDS
    assert all(p.progress == 0 and not p.completed for p in progress)
    assert [p.target for p in progress] == [Decimal("10"), Decimal("50000"), Decimal("3")]


def test_count_progress_reflects_todays_trades(engine, make_event, fixed_now) -> None:
    for _ in range(4):
        engine.process(make_event())
    daily = _by_rule(engine.progress("u1", fixed_now))["daily_10_trades"]
    assert (daily.progress, daily.completed) == (Decimal("4"), False)


def test_completed_yesterday_shows_zero_today(engine, make_event, fixed_now) -> None:
    yesterday = fixed_now - timedelta(days=1)
    for _ in range(10):
        engine.process(make_event(ts=yesterday))
    assert _by_rule(engine.progress("u1", yesterday))["daily_10_trades"].completed is True
    daily = _by_rule(engine.progress("u1", fixed_now))["daily_10_trades"]
    assert (daily.progress, daily.completed) == (Decimal("0"), False)


def test_weekly_volume_reflects_current_iso_week_only(engine, make_event, fixed_now) -> None:
    engine.process(make_event(volume=Decimal("5000"), ts=fixed_now - timedelta(days=7)))
    engine.process(make_event(volume=Decimal("12000")))
    weekly = _by_rule(engine.progress("u1", fixed_now))["weekly_volume_50k"]
    assert (weekly.progress, weekly.completed) == (Decimal("12000"), False)


def test_streak_progress_is_capped_and_stays_completed(engine, make_event, fixed_now) -> None:
    for _ in range(5):
        engine.process(make_event(pnl=Decimal("1")))
    streak = _by_rule(engine.progress("u1", fixed_now))["streak_3_profit"]
    assert (streak.progress, streak.completed) == (Decimal("3"), True)
    engine.process(make_event(pnl=Decimal("-1")))
    streak = _by_rule(engine.progress("u1", fixed_now))["streak_3_profit"]
    assert (streak.progress, streak.completed) == (Decimal("0"), True)


def test_windowed_rule_without_window_fails_loudly(make_event, fixed_now) -> None:
    # parse_rules forbids this shape; the engine must still not rely on `assert` (review S1).
    broken = ChallengeEngine([Rule("r", RuleKind.COUNT, None, Decimal("1"))])
    with pytest.raises(ValueError, match="has no window"):
        broken.process(make_event())
    with pytest.raises(ValueError, match="has no window"):
        broken.progress("u1", fixed_now)
