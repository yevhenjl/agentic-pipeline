from datetime import timedelta, timezone
from decimal import Decimal

from challenges.domain.engine import Outcome


def test_repeated_event_is_reported_as_duplicate_without_rewards(engine, make_event) -> None:
    event = make_event()
    assert engine.process(event).outcome is Outcome.PROCESSED
    result = engine.process(event)
    assert result.outcome is Outcome.DUPLICATE
    assert result.rewards == []


def test_repeated_event_does_not_change_progress(engine, make_event) -> None:
    for _ in range(9):
        engine.process(make_event())
    tenth = make_event()
    assert len(engine.process(tenth).rewards) == 1
    # Redelivering the 10th trade must not count as an 11th one or re-grant anything.
    assert engine.process(tenth).rewards == []
    # 9 trades + redelivery of the 9th must not complete a fresh day either.
    tomorrow = make_event().ts + timedelta(days=1)
    ninth = None
    for _ in range(9):
        ninth = make_event(ts=tomorrow)
        engine.process(ninth)
    assert engine.process(ninth).rewards == []


def test_same_id_with_different_content_is_a_mismatch_without_effect(engine, make_event) -> None:
    for _ in range(2):
        engine.process(make_event(pnl=Decimal("10")))
    original = make_event(event_id="e-x", pnl=Decimal("-1"))
    engine.process(original)
    tampered = make_event(event_id="e-x", pnl=Decimal("10"))
    result = engine.process(tampered)
    assert result.outcome is Outcome.DUPLICATE_MISMATCH
    assert result.rewards == []


def test_formatting_only_differences_are_not_a_mismatch(engine, make_event) -> None:
    first = make_event(event_id="e-f", pnl=Decimal("15.20"))
    plus_two = timezone(timedelta(hours=2))
    same_instant_other_offset = first.ts.astimezone(plus_two)
    again = make_event(event_id="e-f", pnl=Decimal("15.2"), ts=same_instant_other_offset)
    engine.process(first)
    assert engine.process(again).outcome is Outcome.DUPLICATE


def test_ignored_type_redelivery_is_a_duplicate(engine, make_event) -> None:
    event = make_event(type="deposit")
    assert engine.process(event).outcome is Outcome.IGNORED_TYPE
    assert engine.process(event).outcome is Outcome.DUPLICATE


def test_dedup_is_global_across_users(engine, make_event) -> None:
    engine.process(make_event(event_id="e-g", user_id="u1"))
    assert engine.process(make_event(event_id="e-g", user_id="u2")).outcome is (
        Outcome.DUPLICATE_MISMATCH
    )
