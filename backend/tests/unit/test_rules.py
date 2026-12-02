from decimal import Decimal
from typing import Any

import pytest

from challenges.config import RULES
from challenges.domain.rules import Rule, RuleKind, Window, parse_rules


def test_task_rules_parse_with_decimal_targets() -> None:
    rules = parse_rules(RULES)
    assert [r.id for r in rules] == ["daily_10_trades", "weekly_volume_50k", "streak_3_profit"]
    assert rules[0] == Rule(
        id="daily_10_trades", kind=RuleKind.COUNT, window=Window.DAY, target=Decimal("10")
    )
    assert rules[1].kind is RuleKind.SUM_VOLUME
    assert rules[1].window is Window.WEEK
    assert rules[1].target == Decimal("50000")
    assert isinstance(rules[1].target, Decimal)
    assert rules[2].kind is RuleKind.PROFIT_STREAK
    assert rules[2].window is None


def test_string_target_is_accepted_as_decimal() -> None:
    (rule,) = parse_rules([{"id": "v", "kind": "sum_volume", "window": "day", "target": "0.5"}])
    assert rule.target == Decimal("0.5")


@pytest.mark.parametrize(
    "raw",
    [
        pytest.param({"id": "x", "kind": "bogus", "window": "day", "target": 1}, id="unknown-kind"),
        pytest.param({"id": "x", "kind": "count", "target": 1}, id="count-without-window"),
        pytest.param({"id": "x", "kind": "sum_volume", "target": 1}, id="volume-without-window"),
        pytest.param(
            {"id": "x", "kind": "profit_streak", "window": "day", "target": 3},
            id="streak-with-window",
        ),
        pytest.param({"id": "x", "kind": "count", "window": "day", "target": 1.5}, id="float"),
        pytest.param({"id": "x", "kind": "count", "window": "day", "target": 0}, id="zero"),
        pytest.param({"id": "x", "kind": "count", "window": "day", "target": -1}, id="negative"),
        pytest.param(
            {"id": "x", "kind": "count", "window": "day", "target": "2.5"}, id="fractional-count"
        ),
        pytest.param({"id": "x", "kind": "profit_streak", "target": "2.5"}, id="fractional-streak"),
        pytest.param({"id": "x", "kind": "count", "window": "month", "target": 1}, id="bad-window"),
        pytest.param({"id": "", "kind": "count", "window": "day", "target": 1}, id="empty-id"),
        pytest.param(
            {"id": "x", "kind": "sum_volume", "window": "day", "target": "NaN"}, id="nan-target"
        ),
        pytest.param(
            {"id": "x", "kind": "sum_volume", "window": "day", "target": "Infinity"},
            id="infinite-target",
        ),
        pytest.param({"id": "x", "kind": "count", "window": "day", "target": True}, id="bool"),
        pytest.param(
            {"id": "x", "kind": "count", "window": "day", "target": 1, "extra": 1},
            id="unknown-key",
        ),
        *[
            pytest.param(
                {"id": "x", "kind": "sum_volume", "window": "day", "target": target},
                id=f"volume-target-{target!r}",
            )
            for target in (" 10.0 ", "10.0 ", " 10", "1e3", "1_000", "+5", "-5", "5.", ".5", "")
        ],
        *[
            pytest.param(
                {"id": "x", "kind": kind, "target": target, **extra},
                id=f"{kind}-target-{target!r}",
            )
            for kind, extra in (
                ("count", {"window": "day"}),
                ("profit_streak", {}),
            )
            for target in ("10.0", "10.00", " 10", "10 ", "1e3", "1_000", "+5", "-5")
        ],
    ],
)
def test_invalid_rule_is_rejected_at_startup(raw: dict[str, Any]) -> None:
    with pytest.raises(ValueError):
        parse_rules([raw])


def test_duplicate_rule_id_is_rejected_at_startup() -> None:
    raw = {"id": "dup", "kind": "count", "window": "day", "target": 1}
    with pytest.raises(ValueError, match="dup"):
        parse_rules([raw, dict(raw)])


@pytest.mark.parametrize(
    ("kind", "extra", "target", "expected"),
    [
        ("count", {"window": "day"}, "10", Decimal("10")),
        ("count", {"window": "day"}, 10, Decimal("10")),
        ("profit_streak", {}, "3", Decimal("3")),
        ("sum_volume", {"window": "week"}, "50000", Decimal("50000")),
        ("sum_volume", {"window": "week"}, "0.5", Decimal("0.5")),
        ("sum_volume", {"window": "week"}, "10.0", Decimal("10.0")),
    ],
)
def test_strict_target_forms_are_accepted(
    kind: str, extra: dict[str, Any], target: Any, expected: Decimal
) -> None:
    (rule,) = parse_rules([{"id": "x", "kind": kind, "target": target, **extra}])
    assert rule.target == expected
