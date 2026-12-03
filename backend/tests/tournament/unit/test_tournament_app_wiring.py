import pytest
from fastapi.testclient import TestClient

from tournament.api.app import build_default_app


def test_default_app_builds_with_an_empty_environment() -> None:
    app = build_default_app({})
    with TestClient(app) as client:
        response = client.post(
            "/tournaments/demo/trades",
            json={"user_id": "alice", "symbol": "BTCUSDT", "side": "buy", "qty": "0.05"},
            headers={"X-User-Id": "alice", "Idempotency-Key": "key-00000001"},
        )
    assert response.status_code == 201
    assert response.json()["price"] == "97000"
    uuid_text = response.json()["trade_id"]
    assert len(uuid_text) == 36
    assert uuid_text[14] == "4"  # UUID version 4


def test_default_app_uses_the_configured_rate_limit() -> None:
    app = build_default_app(
        {
            "TOURNAMENT_RATE_LIMIT_CAPACITY": "1",
            "TOURNAMENT_RATE_LIMIT_REFILL_PER_SECOND": "0.001",
        }
    )
    client = TestClient(app)
    payload = {"user_id": "alice", "symbol": "BTCUSDT", "side": "buy", "qty": "0.001"}
    headers = {"X-User-Id": "alice", "Idempotency-Key": "key-00000001"}
    assert client.post("/tournaments/demo/trades", json=payload, headers=headers).status_code == 201
    assert client.post("/tournaments/demo/trades", json=payload, headers=headers).status_code == 429


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("TOURNAMENT_RATE_LIMIT_CAPACITY", "0"),
        ("TOURNAMENT_RATE_LIMIT_REFILL_PER_SECOND", "inf"),
        ("TOURNAMENT_SEED_DEMO", "true"),
    ],
)
def test_invalid_setting_stops_startup_naming_the_variable(name: str, value: str) -> None:
    with pytest.raises(ValueError, match=name):
        build_default_app({name: value})


def _leaderboard(env: dict[str, str], headers: dict[str, str] | None = None) -> dict[str, object]:
    client = TestClient(build_default_app(env))
    response = client.get("/tournaments/demo/leaderboard?limit=100", headers=headers or {})
    assert response.status_code == 200
    return response.json()  # type: ignore[no-any-return]


def test_seeded_demo_is_populated_from_the_first_read() -> None:
    body = _leaderboard({"TOURNAMENT_SEED_DEMO": "1"}, {"X-User-Id": "demo-user"})
    entries = body["entries"]
    assert isinstance(entries, list)
    assert len(entries) == 31
    assert body["seq"] == 1
    users = {entry["user_id"] for entry in entries}
    assert users == {f"bot-{i:02d}" for i in range(1, 31)} | {"demo-user"}
    standing = body["standing"]
    assert isinstance(standing, dict)
    assert standing["pnl_pct"] == "-0.50"
    assert standing["user_id"] == "demo-user"


@pytest.mark.parametrize("env", [{}, {"TOURNAMENT_SEED_DEMO": "0"}])
def test_demo_is_empty_without_seeding(env: dict[str, str]) -> None:
    assert _leaderboard(env) == {"seq": 0, "entries": [], "standing": None}
