"""Price service and its random-walk mock (FR-016, research R3). No floats."""

from __future__ import annotations

import random
from collections.abc import Mapping
from decimal import ROUND_HALF_EVEN, Decimal
from typing import Protocol

CENT = Decimal("0.01")
STEPS = 2000  # +-2000 / 10^7 = +-0.02 %
SCALE = Decimal(10_000_000)


class PriceService(Protocol):
    def current(self, symbol: str) -> Decimal: ...

    def tick(self) -> None: ...


class PriceWalk:
    def __init__(self, start: Mapping[str, Decimal], rng: random.Random) -> None:
        self._prices = dict(start)
        self._rng = rng

    def current(self, symbol: str) -> Decimal:
        return self._prices[symbol]

    def tick(self) -> None:
        for symbol, price in self._prices.items():
            factor = 1 + Decimal(self._rng.randint(-STEPS, STEPS)) / SCALE
            self._prices[symbol] = (price * factor).quantize(CENT, rounding=ROUND_HALF_EVEN)
