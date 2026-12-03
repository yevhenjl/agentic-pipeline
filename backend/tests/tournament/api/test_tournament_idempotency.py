from __future__ import annotations

import asyncio
from collections.abc import Callable
from decimal import Decimal
from typing import Any

import httpx2 as httpx
import pytest
from tournament_support import TournamentEnv

ALICE = {"X-User-Id": "alice"}
BOB = {"X-User-Id": "bob"}
KEY = "key-00000001"


def body(**overrides: Any) -> dict[str, Any]:
    fields: dict[str, Any] = {"user_id": "alice", "symbol": "BTCUSDT", "side": "buy", "qty": "0.05"}
    fields.update(overrides)
    return fields


def post(
    env: TournamentEnv,
    payload: Any = None,
    key: str | None = KEY,
    identity: dict[str, str] | None = None,
    tournament: str = "demo",
) -> Any:
    headers = dict(ALICE if identity is None else identity)
    if key is not None:
        headers["Idempotency-Key"] = key
    return env.client.post(
        f"/tournaments/{tournament}/trades",
        json=body() if payload is None else payload,
        headers=headers,
    )


def assert_error(response: Any, status: int, code: str) -> None:
    assert response.status_code == status, response.text
    assert response.json()["code"] == code


def alice_cash(env: TournamentEnv) -> Decimal:
    return env.books["demo"].participants["alice"].cash


# --- key format (FR-012) ---


def test_missing_key_is_400_idempotency_key_required(env: TournamentEnv) -> None:
    assert_error(post(env, key=None), 400, "idempotency_key_required")
    assert env.books["demo"].participants == {}


@pytest.mark.parametrize(
    "key",
    ["a" * 7, "a" * 65, "", "key with space", "key.00001", "key-0000!"],
)
def test_malformed_key_is_400_idempotency_key_required(env: TournamentEnv, key: str) -> None:
    response = env.client.post(
        "/tournaments/demo/trades",
        json=body(),
        headers={**ALICE, "Idempotency-Key": key},
    )
    assert_error(response, 400, "idempotency_key_required")
    assert env.books["demo"].participants == {}


@pytest.mark.parametrize("length", [8, 64])
def test_key_of_8_and_64_characters_is_accepted(env: TournamentEnv, length: int) -> None:
    assert post(env, key="k" * length).status_code == 201


def test_key_boundaries_7_8_64_65(env: TournamentEnv) -> None:
    assert_error(post(env, key="k" * 7), 400, "idempotency_key_required")
    assert post(env, key="k" * 8, payload=body(qty="0.01")).status_code == 201
    assert post(env, key="k" * 64, payload=body(qty="0.01")).status_code == 201
    assert_error(post(env, key="k" * 65), 400, "idempotency_key_required")


def test_key_alphabet_allows_underscore_and_dash(env: TournamentEnv) -> None:
    assert post(env, key="Az09_-Az09").status_code == 201


# --- order of checks (FR-011) ---


def test_missing_key_is_checked_after_the_403_step(env: TournamentEnv) -> None:
    assert_error(post(env, body(user_id="bob"), key=None), 403, "forbidden")


def test_missing_key_is_checked_after_404_and_401(env: TournamentEnv) -> None:
    assert_error(post(env, key=None, tournament="nope"), 404, "tournament_not_found")
    assert_error(post(env, key=None, identity={}), 401, "unauthenticated")


def test_schema_error_beats_missing_key(env: TournamentEnv) -> None:
    assert post(env, body(qty="0"), key=None).status_code == 422


def test_missing_key_after_rate_limit(make_env: Callable[..., TournamentEnv]) -> None:
    env = make_env(capacity=1, refill=1)
    assert_error(post(env, key=None), 400, "idempotency_key_required")
    assert_error(post(env, key=None), 429, "rate_limited")


# --- replay (FR-013) ---


def test_retry_returns_the_identical_response_and_executes_once(env: TournamentEnv) -> None:
    first = post(env)
    second = post(env)
    assert first.status_code == second.status_code == 201
    assert first.json() == second.json()
    assert second.json()["trade_id"] == "trade-1"
    assert alice_cash(env) == Decimal("5150")
    assert env.books["demo"].participants["alice"].positions == {"BTCUSDT": Decimal("0.05")}
    assert post(env, key="key-00000002").json()["trade_id"] == "trade-2"  # id not consumed


def test_replay_is_unchanged_after_the_price_moved(env: TournamentEnv) -> None:
    first = post(env).json()
    env.prices.prices["BTCUSDT"] = Decimal("100000")
    assert post(env).json() == first
    assert alice_cash(env) == Decimal("5150")


def test_equivalent_normalised_body_replays(env: TournamentEnv) -> None:
    first = post(env, body(qty="0.10"))
    second = post(env, body(qty="0.1"))
    third = post(env, body(qty="0.10000000"))
    assert first.status_code == second.status_code == third.status_code == 201
    assert first.json() == second.json() == third.json()
    assert first.json()["trade_id"] == "trade-1"
    assert env.books["demo"].participants["alice"].positions == {"BTCUSDT": Decimal("0.1")}


def test_extra_body_fields_do_not_change_the_fingerprint(env: TournamentEnv) -> None:
    first = post(env)
    second = post(env, body(note="retry"))
    assert second.status_code == 201
    assert second.json() == first.json()


# --- conflict (FR-013) ---


@pytest.mark.parametrize(
    "other",
    [
        pytest.param({"qty": "0.06"}, id="qty"),
        pytest.param({"side": "sell"}, id="side"),
        pytest.param({"symbol": "ETHUSDT"}, id="symbol"),
        pytest.param({"symbol": "SOLUSDT"}, id="unknown-symbol"),
    ],
)
def test_same_key_with_a_different_body_is_409_and_executes_nothing(
    env: TournamentEnv, other: dict[str, Any]
) -> None:
    first = post(env)
    assert first.status_code == 201
    assert_error(post(env, body(**other)), 409, "idempotency_conflict")
    assert alice_cash(env) == Decimal("5150")
    assert env.books["demo"].participants["alice"].positions == {"BTCUSDT": Decimal("0.05")}
    assert post(env).json() == first.json()  # the original is still replayed


def test_conflict_response_is_the_standard_error_body(env: TournamentEnv) -> None:
    post(env)
    response = post(env, body(qty="0.06"))
    assert set(response.json()) == {"code", "detail"}
    assert isinstance(response.json()["detail"], str)


def test_conflict_against_a_stored_rejection(env: TournamentEnv) -> None:
    assert_error(post(env, body(qty="1")), 400, "insufficient_cash")
    assert_error(post(env, body(qty="2")), 409, "idempotency_conflict")


# --- stored rejections (ADR-0002) ---


def test_insufficient_cash_retry_stays_rejected_after_the_price_fell(
    env: TournamentEnv,
) -> None:
    payload = body(qty="0.2")  # costs 19400 > 10000
    first = post(env, payload)
    assert_error(first, 400, "insufficient_cash")
    env.prices.prices["BTCUSDT"] = Decimal("1000")  # would now be affordable
    second = post(env, payload)
    assert second.status_code == 400
    assert second.json() == first.json()
    assert env.books["demo"].participants == {}
    # a new attempt needs a new key
    assert post(env, payload, key="key-00000002").status_code == 201


def test_insufficient_position_retry_stays_rejected_after_a_buy(env: TournamentEnv) -> None:
    sell = body(side="sell", qty="0.05")
    first = post(env, sell)
    assert_error(first, 400, "insufficient_position")
    assert post(env, key="key-00000002").status_code == 201  # now a position exists
    second = post(env, sell)
    assert second.status_code == 400
    assert second.json() == first.json()
    assert alice_cash(env) == Decimal("5150")


def test_unknown_symbol_retry_returns_the_same_400(env: TournamentEnv) -> None:
    payload = body(symbol="SOLUSDT")
    first = post(env, payload)
    assert_error(first, 400, "unknown_symbol")
    second = post(env, payload)
    assert second.status_code == 400
    assert second.json() == first.json()


# --- non-stored outcomes leave the key unused ---


def test_missing_key_refusal_does_not_use_a_key(env: TournamentEnv) -> None:
    assert_error(post(env, key="short"), 400, "idempotency_key_required")
    assert post(env, key="short-key").status_code == 201


def test_401_leaves_the_key_unused(env: TournamentEnv) -> None:
    assert_error(post(env, identity={}), 401, "unauthenticated")
    assert post(env).status_code == 201
    assert env.books["demo"].participants["alice"].cash == Decimal("5150")


def test_403_leaves_the_key_unused(env: TournamentEnv) -> None:
    assert_error(post(env, body(user_id="bob")), 403, "forbidden")
    assert post(env).status_code == 201


def test_404_leaves_the_key_unused(env: TournamentEnv) -> None:
    assert_error(post(env, tournament="nope"), 404, "tournament_not_found")
    assert post(env).status_code == 201


def test_409_does_not_overwrite_the_record_and_a_new_key_executes(
    env: TournamentEnv,
) -> None:
    post(env)
    assert_error(post(env, body(qty="0.06")), 409, "idempotency_conflict")
    assert_error(post(env, body(qty="0.06")), 409, "idempotency_conflict")  # record unchanged
    assert post(env).json()["trade_id"] == "trade-1"
    assert post(env, body(qty="0.01"), key="key-00000002").status_code == 201


def test_422_leaves_the_key_unused(env: TournamentEnv) -> None:
    assert post(env, body(qty="0")).status_code == 422
    assert post(env, body(qty="0.123456789")).status_code == 422
    assert post(env).status_code == 201


def test_429_leaves_the_key_unused(make_env: Callable[..., TournamentEnv]) -> None:
    from datetime import timedelta

    env = make_env(capacity=1, refill=1)
    assert post(env, key="key-00000009", payload=body(qty="0.001")).status_code == 201
    assert_error(post(env), 429, "rate_limited")
    env.clock.advance(timedelta(seconds=1))
    response = post(env)
    assert response.status_code == 201
    assert response.json()["qty"] == "0.05"
    assert alice_cash(env) == Decimal("10000") - Decimal("97") - Decimal("4850")


# --- scoping ---


def test_same_key_from_two_users_executes_twice(env: TournamentEnv) -> None:
    alice = post(env)
    bob = post(env, body(user_id="bob"), identity=BOB)
    assert alice.status_code == bob.status_code == 201
    assert alice.json()["trade_id"] != bob.json()["trade_id"]
    assert set(env.books["demo"].participants) == {"alice", "bob"}


def test_same_key_with_a_different_body_from_another_user_is_not_a_conflict(
    env: TournamentEnv,
) -> None:
    post(env)
    bob = post(env, body(user_id="bob", qty="0.01"), identity=BOB)
    assert bob.status_code == 201


# --- replays consume rate limit (FR-015) ---


def test_replays_consume_rate_limit_tokens(make_env: Callable[..., TournamentEnv]) -> None:
    env = make_env(capacity=3, refill=1)
    assert post(env).status_code == 201
    assert post(env).status_code == 201  # replay
    assert post(env).status_code == 201  # replay
    assert_error(post(env), 429, "rate_limited")
    assert alice_cash(env) == Decimal("5150")


def test_stored_rejection_replays_consume_rate_limit_tokens(
    make_env: Callable[..., TournamentEnv],
) -> None:
    env = make_env(capacity=2, refill=1)
    payload = body(symbol="SOLUSDT")
    assert_error(post(env, payload), 400, "unknown_symbol")
    assert_error(post(env, payload), 400, "unknown_symbol")
    assert_error(post(env, payload), 429, "rate_limited")


# --- no await between lookup, domain call and store (A1) ---


def test_concurrent_requests_with_one_key_execute_once(env: TournamentEnv) -> None:
    async def run() -> list[httpx.Response]:
        transport = httpx.ASGITransport(app=env.client.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            headers = {**ALICE, "Idempotency-Key": KEY}
            return list(
                await asyncio.gather(
                    *(
                        client.post("/tournaments/demo/trades", json=body(), headers=headers)
                        for _ in range(5)
                    )
                )
            )

    responses = asyncio.run(run())
    assert [r.status_code for r in responses] == [201] * 5
    assert len({r.text for r in responses}) == 1
    assert alice_cash(env) == Decimal("5150")
