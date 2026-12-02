from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from challenges.api.app import build_default_app
from challenges.config import Settings


def test_empty_environment_gives_defaults() -> None:
    assert Settings.from_env({}) == Settings()


def test_environment_overrides_every_setting() -> None:
    settings = Settings.from_env(
        {
            "CHALLENGES_FUTURE_TOLERANCE_SECONDS": "30",
            "CHALLENGES_RATE_LIMIT_CAPACITY": "7",
            "CHALLENGES_RATE_LIMIT_REFILL_PER_SECOND": "0.5",
        }
    )
    assert settings == Settings(
        future_tolerance=timedelta(seconds=30),
        rate_limit_capacity=7,
        rate_limit_refill_per_second=0.5,
    )


def test_unrelated_variables_are_ignored() -> None:
    assert Settings.from_env({"PATH": "/bin", "CHALLENGES_OTHER": "x"}) == Settings()


@pytest.mark.parametrize(
    ("name", "value"),
    [
        pytest.param("CHALLENGES_FUTURE_TOLERANCE_SECONDS", "five", id="tolerance-not-int"),
        pytest.param("CHALLENGES_FUTURE_TOLERANCE_SECONDS", "-1", id="tolerance-negative"),
        pytest.param("CHALLENGES_RATE_LIMIT_CAPACITY", "1.5", id="capacity-not-int"),
        pytest.param("CHALLENGES_RATE_LIMIT_CAPACITY", "0", id="capacity-zero"),
        pytest.param("CHALLENGES_RATE_LIMIT_REFILL_PER_SECOND", "fast", id="refill-not-number"),
        pytest.param("CHALLENGES_RATE_LIMIT_REFILL_PER_SECOND", "0", id="refill-zero"),
        pytest.param("CHALLENGES_RATE_LIMIT_REFILL_PER_SECOND", "nan", id="refill-nan"),
        pytest.param("CHALLENGES_RATE_LIMIT_REFILL_PER_SECOND", "inf", id="refill-inf"),
    ],
)
def test_invalid_value_fails_fast_naming_the_variable(name: str, value: str) -> None:
    with pytest.raises(ValueError, match=name):
        Settings.from_env({name: value})


def test_default_app_reads_settings_from_environment() -> None:
    # The default app uses the real clock, so refill must be slow enough not to matter.
    env = {
        "CHALLENGES_RATE_LIMIT_CAPACITY": "1",
        "CHALLENGES_RATE_LIMIT_REFILL_PER_SECOND": "0.001",
    }
    client = TestClient(build_default_app(env))
    ts = datetime.now(UTC).isoformat()
    body = {"user_id": "u1", "type": "trade_closed", "pnl": "1", "volume": "1", "ts": ts}
    first = client.post("/events", json={**body, "event_id": "e-1"})
    second = client.post("/events", json={**body, "event_id": "e-2"})
    assert (first.status_code, second.status_code) == (200, 429)
