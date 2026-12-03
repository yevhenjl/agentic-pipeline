"""Test doubles shared by the tournament tests."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from fastapi.testclient import TestClient

from tournament.config import PRICE_TICK_S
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
    """Injected sleep: lets a budget of periods pass at once per task, then blocks until cancelled.

    `budget` is for the 100 ms price task (`calls`), `leaderboard_budget` for every other period,
    i.e. the 500 ms leaderboard task (`leaderboard_calls`).
    """

    def __init__(self, budget: int, leaderboard_budget: int = 0) -> None:
        self.budget = budget
        self.leaderboard_budget = leaderboard_budget
        self.calls = 0
        self.leaderboard_calls = 0
        self.periods: list[float] = []
        self.cancelled = False
        self._released = asyncio.Event()

    async def release_leaderboard(self) -> None:
        """Let the waiting leaderboard period elapse once (the next one blocks again)."""
        self._released.set()

    async def __call__(self, period: float) -> None:
        self.periods.append(period)
        if period == PRICE_TICK_S:
            self.calls += 1
            allowed = self.calls <= self.budget
        else:
            self.leaderboard_calls += 1
            allowed = self.leaderboard_calls <= self.leaderboard_budget
        try:
            if allowed:
                await asyncio.sleep(0)
            elif period == PRICE_TICK_S:
                await asyncio.Event().wait()
            else:
                await self._released.wait()
                self._released.clear()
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
