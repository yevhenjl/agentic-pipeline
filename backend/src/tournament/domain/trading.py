"""Pure trade rules (FR-004, FR-008): no I/O, no clock, no randomness."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Literal

STARTING_DEPOSIT = Decimal("10000")
SYMBOLS = ("BTCUSDT", "ETHUSDT")

Side = Literal["buy", "sell"]
RejectionCode = Literal["insufficient_cash", "insufficient_position", "unknown_symbol"]


@dataclass(frozen=True, slots=True)
class Participant:
    cash: Decimal
    positions: Mapping[str, Decimal] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class TradeResult:
    """An accepted trade; `participant`, `cash` and `position` are the values after it."""

    symbol: str
    side: Side
    qty: Decimal
    price: Decimal
    cash: Decimal
    position: Decimal
    participant: Participant


@dataclass(frozen=True, slots=True)
class Rejection:
    code: RejectionCode
    detail: str


def execute_trade(
    participant: Participant | None,
    symbol: str,
    side: Side,
    qty: Decimal,
    price: Decimal | None,
) -> TradeResult | Rejection:
    """Settle one trade at `price`; `price` is None when the symbol has no price (unknown)."""
    if symbol not in SYMBOLS or price is None:
        return Rejection("unknown_symbol", f"unknown symbol {symbol}")
    current = participant if participant is not None else Participant(STARTING_DEPOSIT)
    position = current.positions.get(symbol, Decimal(0))
    value = qty * price
    if side == "buy":
        if value > current.cash:
            return Rejection("insufficient_cash", "not enough cash for this trade")
        cash, position = current.cash - value, position + qty
    else:
        if qty > position:
            return Rejection("insufficient_position", "not enough position to sell")
        cash, position = current.cash + value, position - qty
    updated = Participant(cash, {**current.positions, symbol: position})
    return TradeResult(symbol, side, qty, price, cash, position, updated)
