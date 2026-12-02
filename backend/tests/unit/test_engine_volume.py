from datetime import UTC, datetime, timedelta
from decimal import Decimal

from challenges.domain.engine import Reward

WEEKLY = "weekly_volume_50k"


def _weekly(rewards: list[Reward]) -> list[Reward]:
    return [r for r in rewards if r.rule_id == WEEKLY]


def test_volume_exactly_at_target_grants_weekly_reward(engine, make_event) -> None:
    engine.process(make_event(volume=Decimal("49000")))
    last = make_event(volume=Decimal("1000"))
    assert _weekly(engine.process(last).rewards) == [
        Reward(rule_id=WEEKLY, user_id="u1", window_key="week:2026-W49", event_id=last.event_id)
    ]


def test_volume_just_below_target_grants_nothing(engine, make_event) -> None:
    assert _weekly(engine.process(make_event(volume=Decimal("49999.99"))).rewards) == []


def test_volume_reward_is_not_duplicated_in_the_same_week(engine, make_event) -> None:
    engine.process(make_event(volume=Decimal("50000")))
    assert _weekly(engine.process(make_event(volume=Decimal("50000"))).rewards) == []


def test_new_iso_week_starts_from_zero(engine, make_event, fixed_now) -> None:
    engine.process(make_event(volume=Decimal("49000")))
    next_week = fixed_now + timedelta(days=7)
    assert _weekly(engine.process(make_event(volume=Decimal("1000"), ts=next_week)).rewards) == []


def test_sunday_and_monday_trades_land_in_different_weeks(engine, make_event) -> None:
    sunday = datetime(2026, 12, 6, 23, 59, 59, tzinfo=UTC)
    monday = datetime(2026, 12, 7, 0, 0, 0, tzinfo=UTC)
    engine.process(make_event(volume=Decimal("49000"), ts=sunday))
    assert _weekly(engine.process(make_event(volume=Decimal("1000"), ts=monday)).rewards) == []


def test_fractional_volumes_sum_exactly(make_event) -> None:
    from challenges.domain.engine import ChallengeEngine
    from challenges.domain.rules import parse_rules

    engine = ChallengeEngine(
        parse_rules([{"id": "one", "kind": "sum_volume", "window": "day", "target": "1"}])
    )
    rewards = []
    for _ in range(10):
        rewards += engine.process(make_event(volume=Decimal("0.1"))).rewards
    # With binary floats 0.1 * 10 == 0.9999999999999999 and the target would be missed.
    assert len(rewards) == 1
