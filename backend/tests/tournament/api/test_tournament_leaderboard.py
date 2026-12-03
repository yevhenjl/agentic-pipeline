from __future__ import annotations

import asyncio
from collections.abc import Callable
from decimal import Decimal
from typing import Any

import pytest
from tournament_support import TournamentEnv

from tournament.domain.trading import Participant

ALICE = {"X-User-Id": "alice"}


def put(env: TournamentEnv, user: str, cash: str, **positions: str) -> None:
    env.books["demo"].participants[user] = Participant(
        Decimal(cash), {symbol: Decimal(qty) for symbol, qty in positions.items()}
    )


def tick(env: TournamentEnv) -> None:
    prices = {symbol: env.prices.current(symbol) for symbol in ("BTCUSDT", "ETHUSDT")}
    env.books["demo"].tick(prices)


def get(
    env: TournamentEnv,
    query: str = "",
    headers: dict[str, str] | None = None,
    tournament: str = "demo",
) -> Any:
    return env.client.get(f"/tournaments/{tournament}/leaderboard{query}", headers=headers or {})


def crowd(env: TournamentEnv, size: int) -> None:
    for index in range(size):
        # Distinct PnL: user-01 is last, the highest number leads.
        put(env, f"user-{index + 1:03d}", str(10000 + index))
    tick(env)


# --- shape (FR-021) ---


def test_empty_tournament_has_seq_zero_no_entries_and_no_standing(env: TournamentEnv) -> None:
    response = get(env)
    assert response.status_code == 200
    assert response.json() == {"seq": 0, "entries": [], "standing": None}


def test_entries_are_in_leaderboard_order_with_string_pnl(env: TournamentEnv) -> None:
    put(env, "bob", "10100")
    put(env, "carl", "10100")
    put(env, "alice", "9900")
    tick(env)
    assert get(env).json() == {
        "seq": 1,
        "entries": [
            {"rank": 1, "user_id": "bob", "pnl_pct": "1.00"},
            {"rank": 1, "user_id": "carl", "pnl_pct": "1.00"},
            {"rank": 3, "user_id": "alice", "pnl_pct": "-1.00"},
        ],
        "standing": None,
    }


def test_leaderboard_is_public_and_not_rate_limited(make_env: Callable[..., Any]) -> None:
    env = make_env(capacity=1, refill=0.001)
    for _ in range(5):
        assert get(env).status_code == 200


# --- cache (FR-020) ---


def test_a_trade_is_invisible_until_the_next_tick(env: TournamentEnv) -> None:
    key = {"Idempotency-Key": "key-00000001"}
    trade = {"user_id": "alice", "symbol": "BTCUSDT", "side": "buy", "qty": "0.05"}
    assert env.client.post("/tournaments/demo/trades", json=trade, headers=ALICE | key).status_code == 201
    assert get(env, headers=ALICE).json() == {"seq": 0, "entries": [], "standing": None}
    tick(env)
    body = get(env, headers=ALICE).json()
    assert body["seq"] == 1
    assert body["entries"] == [{"rank": 1, "user_id": "alice", "pnl_pct": "0.00"}]
    assert body["standing"] == body["entries"][0]


def test_a_price_change_is_invisible_until_the_next_tick(env: TournamentEnv) -> None:
    put(env, "alice", "5150", BTCUSDT="0.05")
    tick(env)
    env.prices.prices["BTCUSDT"] = Decimal("97970")
    assert get(env).json()["entries"][0]["pnl_pct"] == "0.00"
    tick(env)
    body = get(env).json()
    assert body["entries"][0]["pnl_pct"] == "0.49"
    assert body["seq"] == 2


def test_repeated_reads_do_not_change_seq(env: TournamentEnv) -> None:
    put(env, "alice", "10100")
    tick(env)
    assert [get(env).json()["seq"] for _ in range(3)] == [1, 1, 1]


# --- lifespan task with the injected sleep (FR-020) ---


def test_leaderboard_task_ticks_every_500_ms_with_the_injected_sleep(
    make_env: Callable[..., TournamentEnv],
) -> None:
    env = make_env(leaderboard_budget=2)
    put(env, "alice", "5150", BTCUSDT="0.05")
    env.prices.prices["BTCUSDT"] = Decimal("97970")

    async def let_the_loop_run() -> None:
        for _ in range(10):
            await asyncio.sleep(0)

    with env.client as client:
        assert get(env).json() == {"seq": 0, "entries": [], "standing": None}
        client.portal.call(let_the_loop_run)  # type: ignore[union-attr]
        assert get(env).json() == {
            "seq": 1,
            "entries": [{"rank": 1, "user_id": "alice", "pnl_pct": "0.49"}],
            "standing": None,
        }
        assert env.sleep.leaderboard_calls == 3
        assert 0.5 in env.sleep.periods
    assert env.sleep.cancelled


def test_a_book_without_ticks_stays_empty_when_the_leaderboard_task_never_wakes(
    env: TournamentEnv,
) -> None:
    put(env, "alice", "10100")
    with env.client:
        assert get(env).json()["entries"] == []


# --- limit (FR-021) ---


def test_limit_defaults_to_20(env: TournamentEnv) -> None:
    crowd(env, 25)
    entries = get(env).json()["entries"]
    assert len(entries) == 20
    assert entries[0]["user_id"] == "user-025"
    assert entries[-1]["rank"] == 20


@pytest.mark.parametrize(("limit", "count"), [(1, 1), (2, 2), (100, 30), (25, 25)])
def test_limit_accepts_1_to_100(env: TournamentEnv, limit: int, count: int) -> None:
    crowd(env, 30)
    assert len(get(env, f"?limit={limit}").json()["entries"]) == count


@pytest.mark.parametrize("limit", ["0", "101", "-1", "abc", "5.5", "", "1e1"])
def test_limit_out_of_range_or_not_an_integer_is_422(env: TournamentEnv, limit: str) -> None:
    assert get(env, f"?limit={limit}").status_code == 422


def test_limit_inside_a_tie_cuts_by_position(env: TournamentEnv) -> None:
    for user in ("a", "b", "c"):
        put(env, user, "10000")
    tick(env)
    entries = get(env, "?limit=2").json()["entries"]
    assert [(e["rank"], e["user_id"]) for e in entries] == [(1, "a"), (1, "b")]


# --- standing (FR-022) ---


def test_standing_is_null_without_identity(env: TournamentEnv) -> None:
    put(env, "alice", "10100")
    tick(env)
    assert get(env).json()["standing"] is None


def test_standing_is_null_for_a_non_participant(env: TournamentEnv) -> None:
    put(env, "bob", "10100")
    tick(env)
    assert get(env, headers=ALICE).json()["standing"] is None


def test_standing_is_filled_for_a_participant_inside_the_top(env: TournamentEnv) -> None:
    put(env, "alice", "10100")
    put(env, "bob", "9000")
    tick(env)
    body = get(env, headers=ALICE).json()
    assert body["standing"] == {"rank": 1, "user_id": "alice", "pnl_pct": "1.00"}
    assert body["entries"][0] == body["standing"]


def test_standing_is_filled_outside_the_returned_entries(env: TournamentEnv) -> None:
    crowd(env, 30)
    put(env, "alice", "9000")
    tick(env)
    body = get(env, headers=ALICE).json()
    assert len(body["entries"]) == 20
    assert body["standing"] == {"rank": 31, "user_id": "alice", "pnl_pct": "-10.00"}


def test_standing_is_filled_with_a_limit_of_one(env: TournamentEnv) -> None:
    put(env, "bob", "10500")
    put(env, "alice", "10100")
    tick(env)
    body = get(env, "?limit=1", headers=ALICE).json()
    assert [e["user_id"] for e in body["entries"]] == ["bob"]
    assert body["standing"] == {"rank": 2, "user_id": "alice", "pnl_pct": "1.00"}


@pytest.mark.parametrize("header", ["", "bad id!", "a" * 65, "alice/../x"])
def test_invalid_identity_header_is_401(env: TournamentEnv, header: str) -> None:
    response = get(env, headers={"X-User-Id": header})
    assert response.status_code == 401
    assert response.json()["code"] == "unauthenticated"
    assert set(response.json()) == {"code", "detail"}


def test_unknown_tournament_is_404(env: TournamentEnv) -> None:
    response = get(env, tournament="nope")
    assert response.status_code == 404
    assert response.json()["code"] == "tournament_not_found"
    assert set(response.json()) == {"code", "detail"}


def test_malformed_tournament_id_is_422(env: TournamentEnv) -> None:
    assert get(env, tournament="Bad_ID").status_code == 422
