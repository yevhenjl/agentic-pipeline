from datetime import timedelta

from challenges.domain.engine import Outcome, Reward

DAILY = "daily_10_trades"


def _daily(rewards: list[Reward]) -> list[Reward]:
    return [r for r in rewards if r.rule_id == DAILY]


def test_tenth_trade_of_the_day_grants_daily_reward(engine, make_event, fixed_now) -> None:
    for _ in range(9):
        assert _daily(engine.process(make_event()).rewards) == []
    tenth = make_event()
    rewards = _daily(engine.process(tenth).rewards)
    assert rewards == [
        Reward(rule_id=DAILY, user_id="u1", window_key="day:2026-12-02", event_id=tenth.event_id)
    ]


def test_eleventh_trade_of_the_day_does_not_duplicate_reward(engine, make_event) -> None:
    for _ in range(10):
        engine.process(make_event())
    assert _daily(engine.process(make_event()).rewards) == []


def test_next_day_grants_a_new_daily_reward(engine, make_event, fixed_now) -> None:
    for _ in range(10):
        engine.process(make_event())
    tomorrow = fixed_now + timedelta(days=1)
    rewards = []
    for _ in range(10):
        rewards += _daily(engine.process(make_event(ts=tomorrow)).rewards)
    assert [r.window_key for r in rewards] == ["day:2026-12-03"]


def test_losing_trades_count_toward_daily_trades(engine, make_event) -> None:
    from decimal import Decimal

    rewards = []
    for _ in range(10):
        rewards += _daily(engine.process(make_event(pnl=Decimal("-5"))).rewards)
    assert len(rewards) == 1


def test_late_event_counts_toward_its_own_past_window(engine, make_event, fixed_now) -> None:
    yesterday = fixed_now - timedelta(days=1)
    for _ in range(9):
        engine.process(make_event(ts=fixed_now))
    for _ in range(9):
        engine.process(make_event(ts=yesterday))
    late = make_event(ts=yesterday)
    rewards = _daily(engine.process(late).rewards)
    assert rewards == [
        Reward(rule_id=DAILY, user_id="u1", window_key="day:2026-12-01", event_id=late.event_id)
    ]
    # Today's window is still at 9: the late event did not leak into it.
    assert _daily(engine.process(make_event(ts=fixed_now)).rewards)[0].window_key == (
        "day:2026-12-02"
    )


def test_non_trade_event_is_ignored(engine, make_event) -> None:
    for _ in range(9):
        engine.process(make_event())
    result = engine.process(make_event(type="deposit"))
    assert result.outcome is Outcome.IGNORED_TYPE
    assert result.rewards == []
    assert _daily(engine.process(make_event()).rewards) != []


def test_trade_event_is_processed(engine, make_event) -> None:
    assert engine.process(make_event()).outcome is Outcome.PROCESSED


def test_one_event_can_complete_several_rules(make_event) -> None:
    from decimal import Decimal

    from challenges.domain.engine import ChallengeEngine
    from challenges.domain.rules import parse_rules

    engine = ChallengeEngine(
        parse_rules(
            [
                {"id": "one_trade", "kind": "count", "window": "day", "target": 1},
                {"id": "one_profit", "kind": "profit_streak", "target": 1},
            ]
        )
    )
    event = make_event(pnl=Decimal("1"))
    assert [r.rule_id for r in engine.process(event).rewards] == ["one_trade", "one_profit"]


def test_users_progress_independently(engine, make_event) -> None:
    for _ in range(9):
        engine.process(make_event(user_id="u1"))
    assert _daily(engine.process(make_event(user_id="u2")).rewards) == []
