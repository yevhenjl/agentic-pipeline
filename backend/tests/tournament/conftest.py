from __future__ import annotations

import itertools
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from tournament_support import FakePrices, StepSleep, TournamentEnv

from shared.rate_limiter import TokenBucketLimiter
from tournament.api.app import create_app
from tournament.api.auth import authenticate
from tournament.domain.idempotency import IdempotencyStore
from tournament.domain.ranking import LeaderboardBook


@pytest.fixture
def make_env(clock: Any) -> Callable[..., TournamentEnv]:
    def _make(
        capacity: int = 100,
        refill: float = 100.0,
        sleep_budget: int = 0,
        leaderboard_budget: int = 0,
        auth: Callable[[str | None], str] = authenticate,
    ) -> TournamentEnv:
        books = {"demo": LeaderboardBook("demo")}
        prices = FakePrices()
        sleep = StepSleep(sleep_budget, leaderboard_budget)
        ids = itertools.count(1)
        app = create_app(
            books=books,
            prices=prices,
            limiter=TokenBucketLimiter(capacity, refill),
            idempotency=IdempotencyStore(),
            clock=clock,
            trade_ids=lambda: f"trade-{next(ids)}",
            authenticate=auth,
            sleep=sleep,
        )
        return TournamentEnv(TestClient(app), books, prices, clock, sleep)

    return _make


@pytest.fixture
def env(make_env: Callable[..., TournamentEnv]) -> TournamentEnv:
    return make_env()
