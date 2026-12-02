"""Rule configuration: parsing and fail-fast validation (FR-001, FR-002)."""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from enum import StrEnum
from typing import Annotated, Any

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, ValidationError, model_validator


class RuleKind(StrEnum):
    COUNT = "count"
    SUM_VOLUME = "sum_volume"
    PROFIT_STREAK = "profit_streak"


class Window(StrEnum):
    DAY = "day"
    WEEK = "week"


WINDOWED_KINDS = frozenset({RuleKind.COUNT, RuleKind.SUM_VOLUME})
INTEGRAL_KINDS = frozenset({RuleKind.COUNT, RuleKind.PROFIT_STREAK})


@dataclass(frozen=True, slots=True)
class Rule:
    id: str
    kind: RuleKind
    window: Window | None
    target: Decimal


# Strict string form of a target (D27). [0-9] rather than \d (non-ASCII digits). Whitespace,
# underscores, exponents, signs, NaN and Infinity never match.
_TARGET = re.compile(r"[0-9]+(\.[0-9]+)?")


def _target_to_decimal(value: Any) -> Decimal:
    # bool is an int subclass; float would bring binary rounding into money (constitution I).
    if isinstance(value, bool) or not isinstance(value, int | str):
        raise ValueError("target must be an int or a decimal string")
    if isinstance(value, str) and not _TARGET.fullmatch(value):
        raise ValueError(f"target is not a plain decimal string: {value!r}")
    return Decimal(value)


class _RuleConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    id: str = Field(min_length=1)
    kind: RuleKind
    window: Window | None = None
    target: Annotated[Decimal, BeforeValidator(_target_to_decimal)]

    @model_validator(mode="after")
    def _check_shape(self) -> _RuleConfig:
        if self.target <= 0:
            raise ValueError("target must be positive")
        if self.kind in WINDOWED_KINDS and self.window is None:
            raise ValueError(f"rule kind {self.kind} requires a window")
        if self.kind not in WINDOWED_KINDS and self.window is not None:
            raise ValueError(f"rule kind {self.kind} must not have a window")
        # Exponent 0 means digits only: "10.0" (exponent -1) is refused for integral kinds (D27).
        if self.kind in INTEGRAL_KINDS and self.target.as_tuple().exponent != 0:
            raise ValueError(f"rule kind {self.kind} requires an integer target")
        return self


def parse_rules(raw: Sequence[Mapping[str, Any]]) -> tuple[Rule, ...]:
    """Validate the rule config; raise ValueError on any violation (fail-fast at startup)."""
    rules: list[Rule] = []
    seen_ids: set[str] = set()
    for item in raw:
        try:
            cfg = _RuleConfig.model_validate(dict(item))
        except ValidationError as exc:
            raise ValueError(f"invalid rule {item!r}: {exc}") from exc
        if cfg.id in seen_ids:
            raise ValueError(f"duplicate rule id: {cfg.id}")
        seen_ids.add(cfg.id)
        rules.append(Rule(id=cfg.id, kind=cfg.kind, window=cfg.window, target=cfg.target))
    return tuple(rules)
