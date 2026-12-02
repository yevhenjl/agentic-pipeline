import logging
from datetime import timedelta
from typing import Any

import pytest


def _event(clock, **overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "event_id": "e-1",
        "user_id": "u1",
        "type": "trade_closed",
        "pnl": "15.20",
        "volume": "1200",
        "ts": clock().isoformat(),
    }
    body.update(overrides)
    return body


def test_valid_event_is_accepted_without_rewards(app_client) -> None:
    client, _, clock = app_client()
    response = client.post("/events", json=_event(clock))
    assert response.status_code == 200
    assert response.json() == {"rewards": [], "duplicate": False}


def test_tenth_trade_returns_reward(app_client) -> None:
    client, _, clock = app_client()
    for i in range(9):
        client.post("/events", json=_event(clock, event_id=f"e-{i}"))
    response = client.post("/events", json=_event(clock, event_id="e-10"))
    assert response.json()["rewards"] == [
        {
            "rule_id": "daily_10_trades",
            "user_id": "u1",
            "window_key": "day:2026-12-02",
            "event_id": "e-10",
        }
    ]


def test_streak_reward_has_null_window_key(app_client) -> None:
    client, _, clock = app_client()
    for i in range(2):
        client.post("/events", json=_event(clock, event_id=f"e-{i}"))
    rewards = client.post("/events", json=_event(clock, event_id="e-3")).json()["rewards"]
    assert rewards == [
        {"rule_id": "streak_3_profit", "user_id": "u1", "window_key": None, "event_id": "e-3"}
    ]


def test_repeated_event_is_reported_as_duplicate(app_client) -> None:
    client, _, clock = app_client()
    client.post("/events", json=_event(clock))
    response = client.post("/events", json=_event(clock))
    assert response.status_code == 200
    assert response.json() == {"rewards": [], "duplicate": True}


@pytest.mark.parametrize(
    "overrides",
    [
        pytest.param({"pnl": 15.2}, id="pnl-json-number"),
        pytest.param({"volume": 1200}, id="volume-json-number"),
        pytest.param({"pnl": "NaN"}, id="pnl-nan"),
        pytest.param({"volume": "Infinity"}, id="volume-infinity"),
        pytest.param({"pnl": "abc"}, id="pnl-not-decimal"),
        pytest.param({"volume": "0"}, id="volume-zero"),
        pytest.param({"volume": "-1"}, id="volume-negative"),
        pytest.param({"ts": "2026-12-02T12:00:00"}, id="naive-ts"),
        pytest.param({"event_id": ""}, id="empty-event-id"),
        pytest.param({"user_id": ""}, id="empty-user-id"),
        pytest.param({"type": ""}, id="empty-type"),
    ],
)
def test_invalid_event_is_rejected_with_422(app_client, overrides: dict[str, Any]) -> None:
    client, engine, clock = app_client()
    response = client.post("/events", json=_event(clock, **overrides))
    assert response.status_code == 422
    # Nothing was remembered: a valid event with the same id is processed normally.
    assert client.post("/events", json=_event(clock)).json()["duplicate"] is False


@pytest.mark.parametrize("field", ["event_id", "user_id", "type", "pnl", "volume", "ts"])
def test_missing_field_is_rejected_with_422(app_client, field: str) -> None:
    client, _, clock = app_client()
    body = _event(clock)
    del body[field]
    assert client.post("/events", json=body).status_code == 422


def test_extra_fields_are_ignored(app_client) -> None:
    client, _, clock = app_client()
    response = client.post("/events", json=_event(clock, venue="X", user_role="admin"))
    assert response.status_code == 200


def test_event_at_future_tolerance_is_accepted(app_client) -> None:
    client, _, clock = app_client()
    ts = (clock() + timedelta(minutes=5)).isoformat()
    assert client.post("/events", json=_event(clock, ts=ts)).status_code == 200


def test_event_beyond_future_tolerance_is_rejected_and_not_remembered(app_client) -> None:
    client, _, clock = app_client()
    ts = (clock() + timedelta(minutes=5, seconds=1)).isoformat()
    response = client.post("/events", json=_event(clock, ts=ts))
    assert response.status_code == 400
    assert response.json()["code"] == "event_in_future"
    corrected = client.post("/events", json=_event(clock))
    assert corrected.json() == {"rewards": [], "duplicate": False}


def test_exhausted_bucket_returns_429_and_event_is_not_remembered(app_client) -> None:
    client, _, clock = app_client(rate_limit_capacity=2, rate_limit_refill_per_second=1)
    client.post("/events", json=_event(clock, event_id="a"))
    client.post("/events", json=_event(clock, event_id="b"))
    response = client.post("/events", json=_event(clock, event_id="c"))
    assert response.status_code == 429
    assert response.json()["code"] == "rate_limited"
    assert int(response.headers["Retry-After"]) >= 1
    clock.advance(timedelta(seconds=1))
    retry = client.post("/events", json=_event(clock, event_id="c"))
    assert retry.status_code == 200
    assert retry.json()["duplicate"] is False


def test_duplicates_consume_rate_limit_tokens(app_client) -> None:
    client, _, clock = app_client(rate_limit_capacity=2, rate_limit_refill_per_second=1)
    client.post("/events", json=_event(clock))
    client.post("/events", json=_event(clock))
    assert client.post("/events", json=_event(clock)).status_code == 429


def test_invalid_input_does_not_consume_rate_limit_tokens(app_client) -> None:
    client, _, clock = app_client(rate_limit_capacity=1, rate_limit_refill_per_second=1)
    for _ in range(3):
        assert client.post("/events", json=_event(clock, pnl=1)).status_code == 422
    assert client.post("/events", json=_event(clock)).status_code == 200


def test_payload_mismatch_duplicate_logs_warning(app_client, caplog) -> None:
    client, _, clock = app_client()
    client.post("/events", json=_event(clock, pnl="1"))
    with caplog.at_level(logging.INFO, logger="challenges"):
        response = client.post("/events", json=_event(clock, pnl="2"))
    assert response.json() == {"rewards": [], "duplicate": True}
    assert any(r.levelno == logging.WARNING and "e-1" in r.getMessage() for r in caplog.records)


def test_formatting_only_difference_does_not_log_warning(app_client, caplog) -> None:
    client, _, clock = app_client()
    client.post("/events", json=_event(clock, pnl="15.20"))
    with caplog.at_level(logging.INFO, logger="challenges"):
        client.post("/events", json=_event(clock, pnl="15.2"))
    assert not [r for r in caplog.records if r.levelno >= logging.WARNING]


def test_unknown_event_type_is_ignored_and_logged(app_client, caplog) -> None:
    client, _, clock = app_client()
    with caplog.at_level(logging.INFO, logger="challenges"):
        response = client.post("/events", json=_event(clock, type="deposit"))
    assert response.json() == {"rewards": [], "duplicate": False}
    assert any("deposit" in r.getMessage() for r in caplog.records)


def test_very_old_event_is_accepted(app_client) -> None:
    client, _, clock = app_client()
    ts = (clock() - timedelta(days=365)).isoformat()
    response = client.post("/events", json=_event(clock, ts=ts))
    assert response.json() == {"rewards": [], "duplicate": False}


def test_rate_limit_is_keyed_by_caller_not_by_user_id_in_body(app_client) -> None:
    client, _, clock = app_client(rate_limit_capacity=2, rate_limit_refill_per_second=1)
    client.post("/events", json=_event(clock, event_id="a", user_id="u1"))
    client.post("/events", json=_event(clock, event_id="b", user_id="u2"))
    # A third user id in the body does not get a fresh bucket.
    response = client.post("/events", json=_event(clock, event_id="c", user_id="u3"))
    assert response.status_code == 429
