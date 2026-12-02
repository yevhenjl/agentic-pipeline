from datetime import timedelta
from decimal import Decimal


def test_returns_progress_as_strings_for_every_rule(app_client, make_event) -> None:
    client, engine, _ = app_client()
    for _ in range(4):
        engine.process(make_event(volume=Decimal("3000")))
    response = client.get("/users/u1/challenges", headers={"X-User-Id": "u1"})
    assert response.status_code == 200
    assert response.json() == [
        {"rule_id": "daily_10_trades", "progress": "4", "target": "10", "completed": False},
        {
            "rule_id": "weekly_volume_50k",
            "progress": "12000",
            "target": "50000",
            "completed": False,
        },
        {"rule_id": "streak_3_profit", "progress": "3", "target": "3", "completed": True},
    ]


def test_other_users_progress_is_forbidden(app_client) -> None:
    client, _, _ = app_client()
    response = client.get("/users/u2/challenges", headers={"X-User-Id": "u1"})
    assert response.status_code == 403
    assert response.json()["code"] == "forbidden"


def test_missing_identity_is_unauthenticated(app_client) -> None:
    client, _, _ = app_client()
    response = client.get("/users/u1/challenges")
    assert response.status_code == 401
    assert response.json()["code"] == "unauthenticated"


def test_unknown_user_gets_zero_progress_not_404(app_client) -> None:
    client, _, _ = app_client()
    response = client.get("/users/new/challenges", headers={"X-User-Id": "new"})
    assert response.status_code == 200
    assert [item["progress"] for item in response.json()] == ["0", "0", "0"]


def test_current_window_follows_injected_clock(app_client, make_event) -> None:
    client, engine, clock = app_client()
    engine.process(make_event())
    headers = {"X-User-Id": "u1"}
    assert client.get("/users/u1/challenges", headers=headers).json()[0]["progress"] == "1"
    clock.advance(timedelta(days=1))
    assert client.get("/users/u1/challenges", headers=headers).json()[0]["progress"] == "0"
