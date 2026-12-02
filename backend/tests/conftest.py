from __future__ import annotations

import itertools
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest

FIXED_NOW = datetime(2026, 12, 2, 12, 0, tzinfo=UTC)


class FakeClock:
    """Controllable clock: call it to get the current time, advance it explicitly."""

    def __init__(self, now: datetime = FIXED_NOW) -> None:
        self.now = now

    def __call__(self) -> datetime:
        return self.now

    def advance(self, delta: timedelta) -> None:
        self.now += delta


@pytest.fixture
def fixed_now() -> datetime:
    return FIXED_NOW


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


_event_ids = itertools.count(1)


@pytest.fixture
def make_event() -> Callable[..., Any]:
    from challenges.domain.events import TradeEvent

    def _make(**overrides: Any) -> TradeEvent:
        fields: dict[str, Any] = {
            "event_id": f"e-{next(_event_ids)}",
            "user_id": "u1",
            "type": "trade_closed",
            "pnl": Decimal("1"),
            "volume": Decimal("100"),
            "ts": FIXED_NOW,
        }
        fields.update(overrides)
        return TradeEvent(**fields)

    return _make


@pytest.fixture
def engine() -> Any:
    from challenges.config import RULES
    from challenges.domain.engine import ChallengeEngine
    from challenges.domain.rules import parse_rules

    return ChallengeEngine(parse_rules(RULES))


@pytest.fixture
def app_client(clock: FakeClock) -> Callable[..., Any]:
    """Build a TestClient over a fresh app; returns (client, engine, clock)."""
    from fastapi.testclient import TestClient

    from challenges.api.app import create_app
    from challenges.config import RULES, Settings
    from challenges.domain.engine import ChallengeEngine
    from challenges.domain.rate_limiter import TokenBucketLimiter
    from challenges.domain.rules import parse_rules

    def _build(**settings_overrides: Any) -> tuple[TestClient, ChallengeEngine, FakeClock]:
        settings = Settings(**settings_overrides)
        engine = ChallengeEngine(parse_rules(RULES))
        limiter = TokenBucketLimiter(
            settings.rate_limit_capacity, settings.rate_limit_refill_per_second
        )
        app = create_app(engine=engine, limiter=limiter, clock=clock, settings=settings)
        return TestClient(app), engine, clock

    return _build
