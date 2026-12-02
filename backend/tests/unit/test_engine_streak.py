from datetime import timedelta
from decimal import Decimal

from challenges.domain.engine import Reward

STREAK = "streak_3_profit"
PROFIT = Decimal("10")
LOSS = Decimal("-10")


def _streak(rewards: list[Reward]) -> list[Reward]:
    return [r for r in rewards if r.rule_id == STREAK]


def test_three_profitable_trades_grant_streak_reward(engine, make_event) -> None:
    engine.process(make_event(pnl=PROFIT))
    engine.process(make_event(pnl=PROFIT))
    third = make_event(pnl=PROFIT)
    assert _streak(engine.process(third).rewards) == [
        Reward(rule_id=STREAK, user_id="u1", window_key=None, event_id=third.event_id)
    ]


def test_losing_trade_resets_streak(engine, make_event) -> None:
    for pnl in (PROFIT, PROFIT, LOSS, PROFIT, PROFIT):
        assert _streak(engine.process(make_event(pnl=pnl)).rewards) == []


def test_break_even_trade_resets_streak(engine, make_event) -> None:
    for pnl in (PROFIT, PROFIT, Decimal("0"), PROFIT, PROFIT):
        assert _streak(engine.process(make_event(pnl=pnl)).rewards) == []


def test_streak_reward_is_granted_only_once_ever(engine, make_event, fixed_now) -> None:
    for _ in range(3):
        engine.process(make_event(pnl=PROFIT))
    engine.process(make_event(pnl=LOSS))
    later = fixed_now + timedelta(days=30)
    for _ in range(3):
        assert _streak(engine.process(make_event(pnl=PROFIT, ts=later)).rewards) == []


def test_streak_follows_arrival_order_not_timestamp_order(engine, make_event, fixed_now) -> None:
    # The loss arrives last but carries the earliest ts; it still breaks the streak.
    engine.process(make_event(pnl=PROFIT, ts=fixed_now))
    engine.process(make_event(pnl=PROFIT, ts=fixed_now + timedelta(minutes=1)))
    engine.process(make_event(pnl=LOSS, ts=fixed_now - timedelta(hours=1)))
    assert _streak(engine.process(make_event(pnl=PROFIT)).rewards) == []


def test_streaks_of_different_users_are_independent(engine, make_event) -> None:
    engine.process(make_event(user_id="u1", pnl=PROFIT))
    engine.process(make_event(user_id="u1", pnl=PROFIT))
    engine.process(make_event(user_id="u2", pnl=LOSS))
    assert len(_streak(engine.process(make_event(user_id="u1", pnl=PROFIT)).rewards)) == 1
