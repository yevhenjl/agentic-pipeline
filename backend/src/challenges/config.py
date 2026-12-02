"""Static configuration: rules and service settings."""

from dataclasses import dataclass
from datetime import timedelta
from typing import Any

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
