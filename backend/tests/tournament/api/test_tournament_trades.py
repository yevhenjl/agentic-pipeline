from __future__ import annotations

import itertools
import json
from collections.abc import Callable
from datetime import timedelta
from decimal import Decimal
from typing import Any

import pytest
from tournament_support import TournamentEnv

ALICE = {"X-User-Id": "alice"}
_keys = itertools.count(1)


def body(**overrides: Any) -> dict[str, Any]:
    fields: dict[str, Any] = {"user_id": "alice", "symbol": "BTCUSDT", "side": "buy", "qty": "0.05"}
    fields.update(overrides)
    return fields


def post(
    env: TournamentEnv,
    payload: Any = None,
    headers: dict[str, str] | None = None,
    tournament: str = "demo",
) -> Any:
    # Every call is a new intent: it gets a fresh idempotency key (ADR-0002).
    key = {"Idempotency-Key": f"key-{next(_keys):08d}"}
    return env.client.post(
        f"/tournaments/{tournament}/trades",
        json=body() if payload is None else payload,
        headers=key | (ALICE if headers is None else headers),
    )


def assert_error(response: Any, status: int, code: str) -> None:
    assert response.status_code == status, response.text
    payload = response.json()
    assert set(payload) == {"code", "detail"}
    assert payload["code"] == code
    assert isinstance(payload["detail"], str)


# --- worked example and response shape (FR-009, FR-010) ---


def test_first_buy_is_accepted_with_exact_decimal_strings(env: TournamentEnv) -> None:
    response = post(env)
    assert response.status_code == 201
    assert response.json() == {
        "trade_id": "trade-1",
        "symbol": "BTCUSDT",
        "side": "buy",
        "qty": "0.05",
        "price": "97000",
        "cash": "5150",
        "position": "0.05",
    }
    assert response.text.count('"5150"') == 1  # a JSON string, not a number


def test_trade_ids_come_from_the_injected_generator(env: TournamentEnv) -> None:
    first = post(env, body(qty="0.01")).json()["trade_id"]
    second = post(env, body(qty="0.01")).json()["trade_id"]
    assert (first, second) == ("trade-1", "trade-2")


def test_first_accepted_trade_makes_a_participant(env: TournamentEnv) -> None:
    assert env.books["demo"].participants == {}
    post(env)
    participant = env.books["demo"].participants["alice"]
    assert participant.cash == Decimal("5150")
    assert participant.positions == {"BTCUSDT": Decimal("0.05")}


def test_response_echoes_normalised_qty_and_trailing_zero_free_price(env: TournamentEnv) -> None:
    env.prices.prices["BTCUSDT"] = Decimal("97000.50")
    response = post(env, body(qty="0.10000000")).json()
    assert response["qty"] == "0.1"
    assert response["price"] == "97000.5"
    assert response["cash"] == "299.95"


def test_trade_fills_at_the_current_price_at_processing_time(env: TournamentEnv) -> None:
    post(env, body(qty="0.01"))
    env.prices.prices["BTCUSDT"] = Decimal("100000")
    response = post(env, body(side="sell", qty="0.01")).json()
    assert response["price"] == "100000"
    assert response["cash"] == "10030"
    assert response["position"] == "0"


def test_buy_with_cost_equal_to_cash_is_accepted(env: TournamentEnv) -> None:
    post(env)  # cash 5150
    env.prices.prices["BTCUSDT"] = Decimal("103000")
    response = post(env)
    assert response.status_code == 201
    assert response.json()["cash"] == "0"


def test_buy_one_step_above_cash_is_insufficient_cash(env: TournamentEnv) -> None:
    post(env)
    env.prices.prices["BTCUSDT"] = Decimal("103000")
    assert_error(post(env, body(qty="0.05000001")), 400, "insufficient_cash")
    assert env.books["demo"].participants["alice"].cash == Decimal("5150")


def test_sell_whole_position_is_accepted(env: TournamentEnv) -> None:
    post(env)
    response = post(env, body(side="sell", qty="0.05"))
    assert response.status_code == 201
    assert response.json()["position"] == "0"


def test_sell_one_step_above_position_is_insufficient_position(env: TournamentEnv) -> None:
    post(env)
    assert_error(post(env, body(side="sell", qty="0.05000001")), 400, "insufficient_position")


def test_sell_without_position_is_rejected_and_creates_no_participant(env: TournamentEnv) -> None:
    assert_error(post(env, body(side="sell")), 400, "insufficient_position")
    assert env.books["demo"].participants == {}


def test_rejected_first_buy_creates_no_participant(env: TournamentEnv) -> None:
    assert_error(post(env, body(qty="1")), 400, "insufficient_cash")
    assert env.books["demo"].participants == {}


def test_well_formed_unknown_symbol_is_rejected(env: TournamentEnv) -> None:
    assert_error(post(env, body(symbol="SOLUSDT")), 400, "unknown_symbol")
    assert env.books["demo"].participants == {}


def test_eth_trades_use_the_eth_price(env: TournamentEnv) -> None:
    response = post(env, body(symbol="ETHUSDT", qty="2")).json()
    assert response["price"] == "3500"
    assert response["cash"] == "3000"
    assert response["position"] == "2"


# --- schema validation (FR-007) -> 422, nothing changes ---


@pytest.mark.parametrize(
    "overrides",
    [
        pytest.param({"qty": 0.05}, id="qty-json-number"),
        pytest.param({"qty": 1}, id="qty-json-integer"),
        pytest.param({"qty": "0"}, id="qty-zero"),
        pytest.param({"qty": "0.00000000"}, id="qty-zero-with-decimals"),
        pytest.param({"qty": "0.123456789"}, id="qty-nine-decimals"),
        pytest.param({"qty": "01"}, id="qty-leading-zero"),
        pytest.param({"qty": "1e2"}, id="qty-exponent"),
        pytest.param({"qty": "-1"}, id="qty-negative"),
        pytest.param({"qty": "+1"}, id="qty-plus"),
        pytest.param({"qty": ".5"}, id="qty-no-integer-part"),
        pytest.param({"qty": "1."}, id="qty-trailing-dot"),
        pytest.param({"qty": ""}, id="qty-empty"),
        pytest.param({"qty": " 1"}, id="qty-space"),
        pytest.param({"qty": "1\n"}, id="qty-trailing-newline"),
        pytest.param({"qty": None}, id="qty-null"),
        pytest.param({"side": "BUY"}, id="side-uppercase"),
        pytest.param({"side": "hold"}, id="side-unknown"),
        pytest.param({"side": None}, id="side-null"),
        pytest.param({"symbol": "btcusdt"}, id="symbol-lowercase"),
        pytest.param({"symbol": ""}, id="symbol-empty"),
        pytest.param({"symbol": "A" * 21}, id="symbol-too-long"),
        pytest.param({"symbol": "BTC-USDT"}, id="symbol-dash"),
        pytest.param({"symbol": 5}, id="symbol-number"),
        pytest.param({"user_id": ""}, id="user-id-empty"),
        pytest.param({"user_id": "a" * 65}, id="user-id-too-long"),
        pytest.param({"user_id": "a b"}, id="user-id-space"),
        pytest.param({"user_id": 5}, id="user-id-number"),
    ],
)
def test_invalid_body_is_422_and_changes_nothing(
    env: TournamentEnv, overrides: dict[str, Any]
) -> None:
    response = post(env, body(**overrides))
    assert response.status_code == 422
    assert env.books["demo"].participants == {}


@pytest.mark.parametrize("missing", ["user_id", "symbol", "side", "qty"])
def test_missing_field_is_422(env: TournamentEnv, missing: str) -> None:
    payload = body()
    del payload[missing]
    assert post(env, payload).status_code == 422


def test_non_json_and_non_object_bodies_are_422(env: TournamentEnv) -> None:
    raw = env.client.post("/tournaments/demo/trades", content=b"not json", headers=ALICE)
    assert raw.status_code == 422
    assert post(env, ["alice"]).status_code == 422


def test_qty_with_eight_decimals_is_accepted(env: TournamentEnv) -> None:
    response = post(env, body(qty="0.00000001"))
    assert response.status_code == 201
    assert response.json()["qty"] == "0.00000001"


def test_qty_with_nine_decimals_is_refused_while_eight_is_accepted(env: TournamentEnv) -> None:
    assert post(env, body(qty="0.000000010")).status_code == 422
    assert post(env, body(qty="0.00000001")).status_code == 201


def test_qty_zero_is_refused_but_smallest_step_is_accepted(env: TournamentEnv) -> None:
    assert post(env, body(qty="0")).status_code == 422
    assert post(env, body(qty="0.00000001")).status_code == 201


def test_extra_fields_are_ignored(env: TournamentEnv) -> None:
    response = post(env, body(price="1", note="hello", cash="1000000"))
    assert response.status_code == 201
    assert response.json()["price"] == "97000"


def test_huge_qty_is_refused_as_insufficient_cash_not_a_crash(env: TournamentEnv) -> None:
    assert_error(post(env, body(qty="9" * 40)), 400, "insufficient_cash")


# --- tournaments (FR-001, FR-002) ---


@pytest.mark.parametrize("tournament", ["Demo", "-demo", "de_mo", "a" * 65, "DEMO", "de.mo"])
def test_malformed_tournament_id_is_422(env: TournamentEnv, tournament: str) -> None:
    assert post(env, tournament=tournament).status_code == 422


def test_well_formed_unknown_tournament_is_404_and_creates_no_state(env: TournamentEnv) -> None:
    assert_error(post(env, tournament="nope"), 404, "tournament_not_found")
    assert list(env.books) == ["demo"]
    assert env.books["demo"].participants == {}


def test_single_character_and_64_character_ids_are_well_formed(env: TournamentEnv) -> None:
    assert_error(post(env, tournament="a"), 404, "tournament_not_found")
    assert_error(post(env, tournament="a" * 64), 404, "tournament_not_found")
    assert_error(post(env, tournament="0-9"), 404, "tournament_not_found")


# --- identity and check order (FR-006, FR-011) ---


def test_empty_body_without_identity_is_422_not_401(env: TournamentEnv) -> None:
    response = env.client.post("/tournaments/demo/trades", json={})
    assert response.status_code == 422


def test_invalid_body_and_invalid_identity_is_422(env: TournamentEnv) -> None:
    response = post(env, body(qty="0"), headers={"X-User-Id": "a b"})
    assert response.status_code == 422


def test_valid_body_without_identity_is_401(env: TournamentEnv) -> None:
    response = env.client.post("/tournaments/demo/trades", json=body())
    assert_error(response, 401, "unauthenticated")
    assert env.books["demo"].participants == {}


@pytest.mark.parametrize("identity", ["", "a b", "a" * 65, "al!ce"])
def test_invalid_identity_is_401(env: TournamentEnv, identity: str) -> None:
    response = post(env, headers={"X-User-Id": identity})
    assert_error(response, 401, "unauthenticated")
    assert env.books["demo"].participants == {}


def test_identity_of_64_allowed_characters_is_accepted(env: TournamentEnv) -> None:
    user = "A-z_0" * 12 + "abcd"
    assert len(user) == 64
    response = post(env, body(user_id=user), headers={"X-User-Id": user})
    assert response.status_code == 201


def test_identity_beats_unknown_tournament(env: TournamentEnv) -> None:
    response = env.client.post("/tournaments/nope/trades", json=body())
    assert_error(response, 401, "unauthenticated")


def test_rate_limit_beats_unknown_tournament(make_env: Callable[..., TournamentEnv]) -> None:
    env = make_env(capacity=1, refill=1)
    assert_error(post(env, tournament="nope"), 404, "tournament_not_found")
    assert_error(post(env, tournament="nope"), 429, "rate_limited")


def test_unknown_tournament_beats_forbidden(env: TournamentEnv) -> None:
    response = post(env, body(user_id="bob"), tournament="nope")
    assert_error(response, 404, "tournament_not_found")


def test_body_user_other_than_identity_is_403_and_changes_nothing(env: TournamentEnv) -> None:
    response = post(env, body(user_id="bob"))
    assert_error(response, 403, "forbidden")
    assert env.books["demo"].participants == {}


def test_forbidden_beats_domain_rejection(env: TournamentEnv) -> None:
    response = post(env, body(user_id="bob", symbol="SOLUSDT"))
    assert_error(response, 403, "forbidden")


def test_identity_is_read_only_through_the_auth_seam(
    make_env: Callable[..., TournamentEnv],
) -> None:
    env = make_env(auth=lambda raw: "bob")
    response = env.client.post(
        "/tournaments/demo/trades",
        json=body(user_id="bob"),
        headers={"X-User-Id": "alice", "Idempotency-Key": "key-00000001"},
    )
    assert response.status_code == 201
    assert list(env.books["demo"].participants) == ["bob"]


def test_auth_seam_is_called_with_the_raw_header(make_env: Callable[..., TournamentEnv]) -> None:
    seen: list[str | None] = []

    def auth(raw: str | None) -> str:
        seen.append(raw)
        return "alice"

    env = make_env(auth=auth)
    post(env)
    env.client.post("/tournaments/demo/trades", json=body())
    assert seen == ["alice", None]


# --- rate limit (FR-015) ---


def test_burst_beyond_capacity_is_429_with_retry_after(
    make_env: Callable[..., TournamentEnv],
) -> None:
    env = make_env(capacity=3, refill=1)
    for _ in range(3):
        assert post(env, body(qty="0.001")).status_code == 201
    response = post(env, body(qty="0.001"))
    assert_error(response, 429, "rate_limited")
    assert response.headers["Retry-After"] == "1"


def test_limit_applies_to_rejected_trades_too(make_env: Callable[..., TournamentEnv]) -> None:
    env = make_env(capacity=2, refill=1)
    assert_error(post(env, body(side="sell")), 400, "insufficient_position")
    assert_error(post(env, body(side="sell")), 400, "insufficient_position")
    assert_error(post(env, body(side="sell")), 429, "rate_limited")


def test_bucket_refills_with_the_controlled_clock(make_env: Callable[..., TournamentEnv]) -> None:
    env = make_env(capacity=1, refill=0.5)
    assert post(env, body(qty="0.001")).status_code == 201
    assert_error(post(env, body(qty="0.001")), 429, "rate_limited")
    env.clock.advance(timedelta(seconds=1))
    assert_error(post(env, body(qty="0.001")), 429, "rate_limited")
    env.clock.advance(timedelta(seconds=1))
    assert post(env, body(qty="0.001")).status_code == 201


def test_each_user_has_their_own_bucket(make_env: Callable[..., TournamentEnv]) -> None:
    env = make_env(capacity=1, refill=1)
    assert post(env, body(qty="0.001")).status_code == 201
    assert_error(post(env, body(qty="0.001")), 429, "rate_limited")
    bob = post(env, body(user_id="bob", qty="0.001"), headers={"X-User-Id": "bob"})
    assert bob.status_code == 201


def test_malformed_requests_do_not_consume_allowance(
    make_env: Callable[..., TournamentEnv],
) -> None:
    env = make_env(capacity=1, refill=1)
    assert post(env, body(qty="0")).status_code == 422
    assert env.client.post("/tournaments/demo/trades", json=body()).status_code == 401
    assert post(env, body(qty="0.001")).status_code == 201


# --- error bodies (FR-028) ---


@pytest.mark.parametrize(
    ("payload", "headers", "tournament", "status", "code"),
    [
        (None, {}, "demo", 401, "unauthenticated"),
        (body(user_id="bob"), ALICE, "demo", 403, "forbidden"),
        (None, ALICE, "nope", 404, "tournament_not_found"),
        (body(qty="9"), ALICE, "demo", 400, "insufficient_cash"),
        (body(side="sell"), ALICE, "demo", 400, "insufficient_position"),
        (body(symbol="SOLUSDT"), ALICE, "demo", 400, "unknown_symbol"),
    ],
)
def test_error_bodies_hold_only_code_and_detail(
    env: TournamentEnv,
    payload: Any,
    headers: dict[str, str],
    tournament: str,
    status: int,
    code: str,
) -> None:
    assert_error(post(env, payload, headers, tournament), status, code)


def test_error_detail_does_not_echo_the_request(env: TournamentEnv) -> None:
    response = post(env, body(user_id="bob"))
    assert "bob" not in json.dumps(response.json())


# --- price mock lifecycle (FR-016, R4) ---


def test_price_task_runs_with_the_injected_sleep_and_stops_with_the_app(
    make_env: Callable[..., TournamentEnv],
) -> None:
    env = make_env(sleep_budget=3)

    async def let_the_loop_run() -> None:
        import asyncio

        for _ in range(10):
            await asyncio.sleep(0)

    with env.client as client:
        client.portal.call(let_the_loop_run)  # type: ignore[union-attr]
        assert env.prices.ticks == 3
        assert env.sleep.calls == 4
        assert not env.sleep.cancelled
    assert env.sleep.cancelled


def test_failing_price_tick_is_survived(make_env: Callable[..., TournamentEnv]) -> None:
    env = make_env(sleep_budget=3)
    original = env.prices.tick

    def flaky() -> None:
        original()
        if env.prices.ticks == 2:
            raise RuntimeError("boom")

    env.prices.tick = flaky  # type: ignore[method-assign]

    async def let_the_loop_run() -> None:
        import asyncio

        for _ in range(10):
            await asyncio.sleep(0)

    with env.client as client:
        client.portal.call(let_the_loop_run)  # type: ignore[union-attr]
        assert env.prices.ticks == 3
