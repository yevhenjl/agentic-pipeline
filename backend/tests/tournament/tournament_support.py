"""Test doubles shared by the tournament tests."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from fastapi.testclient import TestClient

from tournament.domain.ranking import LeaderboardBook


class FakePrices:
    """Controllable PriceService: prices are set by the test, ticks are only counted."""

    def __init__(self) -> None:
        self.prices = {"BTCUSDT": Decimal("97000"), "ETHUSDT": Decimal("3500")}
        self.ticks = 0

    def current(self, symbol: str) -> Decimal:
        return self.prices[symbol]

    def tick(self) -> None:
        self.ticks += 1


class StepSleep:
    """Injected sleep: lets `budget` periods pass at once, then blocks until cancelled."""

    def __init__(self, budget: int) -> None:
        self.budget = budget
        self.calls = 0
        self.cancelled = False

    async def __call__(self, period: float) -> None:
        self.calls += 1
        try:
            if self.calls <= self.budget:
                await asyncio.sleep(0)
            else:
                await asyncio.Event().wait()
        except asyncio.CancelledError:
            self.cancelled = True
            raise


@dataclass
class TournamentEnv:
    client: TestClient
    books: dict[str, LeaderboardBook]
    prices: FakePrices
    clock: Any
    sleep: StepSleep
