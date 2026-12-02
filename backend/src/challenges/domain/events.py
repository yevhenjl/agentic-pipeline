"""Normalized domain event. Field validation happens at the HTTP boundary (EventIn)."""

from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal

TRADE_CLOSED = "trade_closed"


@dataclass(frozen=True, slots=True)
class TradeEvent:
    event_id: str
    user_id: str
    type: str
    pnl: Decimal
    volume: Decimal
    ts: datetime

    def __post_init__(self) -> None:
        if self.ts.tzinfo is None or self.ts.utcoffset() is None:
            raise ValueError("ts must be timezone-aware")
        # Frozen dataclass: normalize through object.__setattr__.
        object.__setattr__(self, "ts", self.ts.astimezone(UTC))
