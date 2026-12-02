"""Static configuration: rules and service settings."""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

ENV_FUTURE_TOLERANCE_SECONDS = "CHALLENGES_FUTURE_TOLERANCE_SECONDS"
ENV_RATE_LIMIT_CAPACITY = "CHALLENGES_RATE_LIMIT_CAPACITY"
ENV_RATE_LIMIT_REFILL_PER_SECOND = "CHALLENGES_RATE_LIMIT_REFILL_PER_SECOND"

RULES: list[dict[str, Any]] = [
    {"id": "daily_10_trades", "kind": "count", "window": "day", "target": 10},
    {"id": "weekly_volume_50k", "kind": "sum_volume", "window": "week", "target": 50_000},
    {"id": "streak_3_profit", "kind": "profit_streak", "target": 3},
]


@dataclass(frozen=True, slots=True)
class Settings:
    future_tolerance: timedelta = timedelta(minutes=5)
    rate_limit_capacity: int = 100
    # Tokens are not money, so a float rate is allowed (research R8).
    rate_limit_refill_per_second: float = 50.0

    @classmethod
    def from_env(cls, env: Mapping[str, str]) -> Settings:
        """Read overrides from the environment; unset variables keep defaults (FR-018, FR-019).

        Any invalid value raises ValueError naming the variable, so startup fails fast.
        """
        defaults = cls()
        default_tolerance = int(defaults.future_tolerance.total_seconds())
        tolerance = _read(env, ENV_FUTURE_TOLERANCE_SECONDS, int, default_tolerance)
        capacity = _read(env, ENV_RATE_LIMIT_CAPACITY, int, defaults.rate_limit_capacity)
        refill = _read(
            env, ENV_RATE_LIMIT_REFILL_PER_SECOND, float, defaults.rate_limit_refill_per_second
        )
        if tolerance < 0:
            raise ValueError(f"{ENV_FUTURE_TOLERANCE_SECONDS} must be >= 0, got {tolerance}")
        if capacity < 1:
            raise ValueError(f"{ENV_RATE_LIMIT_CAPACITY} must be >= 1, got {capacity}")
        if not math.isfinite(refill) or refill <= 0:
            raise ValueError(f"{ENV_RATE_LIMIT_REFILL_PER_SECOND} must be finite and > 0")
        return cls(
            future_tolerance=timedelta(seconds=tolerance),
            rate_limit_capacity=capacity,
            rate_limit_refill_per_second=refill,
        )


def _read[T](env: Mapping[str, str], name: str, parse: Callable[[str], T], default: T) -> T:
    raw = env.get(name)
    if raw is None:
        return default
    try:
        return parse(raw)
    except ValueError as exc:
        raise ValueError(f"{name} is not a valid {parse.__name__}: {raw!r}") from exc
