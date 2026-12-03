from __future__ import annotations

import logging
from collections.abc import Callable
from decimal import Decimal

import pytest
from starlette.websockets import WebSocketDisconnect
from tournament_support import TournamentEnv

from tournament.api.feed import FeedConnection, FeedHub
from tournament.domain.ranking import LeaderboardBook
from tournament.domain.trading import Participant

PRICES = {"BTCUSDT": Decimal("97000"), "ETHUSDT": Decimal("3500")}


def put(env: TournamentEnv, user: str, cash: str) -> None:
    env.books["demo"].participants[user] = Participant(Decimal(cash))


def tick(env: TournamentEnv) -> None:
    env.books["demo"].tick(PRICES)


def hub_of(env: TournamentEnv) -> FeedHub:
    hub = env.client.app.state.feed_hub  # type: ignore[attr-defined]
    assert isinstance(hub, FeedHub)
    return hub


def publish(env: TournamentEnv, book: LeaderboardBook) -> None:
    env.client.portal.call(hub_of(env).publish, book)  # type: ignore[union-attr]


# --- handshake refusals (FR-023) ---


@pytest.mark.parametrize(
    "path",
    [
        "/tournaments/demo/ws?user_id=bad%20user",
        "/tournaments/demo/ws?user_id=",
        "/tournaments/demo/ws?user_id=" + "a" * 65,
        "/tournaments/nope/ws",
        "/tournaments/Bad_Id/ws",
    ],
)
def test_handshake_is_refused_with_403_before_accept(env: TournamentEnv, path: str) -> None:
    with env.client as client:
        with pytest.raises(WebSocketDisconnect) as refused:
            with client.websocket_connect(path):
                pass
    assert refused.value.code == 1008  # the server answers the handshake with HTTP 403


def test_user_id_of_64_characters_is_accepted(env: TournamentEnv) -> None:
    with (
        env.client as client,
        client.websocket_connect("/tournaments/demo/ws?user_id=" + "a" * 64) as ws,
    ):
        assert ws.receive_json()["type"] == "snapshot"


def test_the_1001st_connection_is_refused_and_closing_one_frees_a_slot(
    env: TournamentEnv,
) -> None:
    with env.client as client:
        hub = hub_of(env)
        hub.max_connections = 2
        first = client.websocket_connect("/tournaments/demo/ws").__enter__()
        second = client.websocket_connect("/tournaments/demo/ws").__enter__()
        first.receive_json()
        second.receive_json()
        with pytest.raises(WebSocketDisconnect) as refused:
            with client.websocket_connect("/tournaments/demo/ws"):
                pass
        assert refused.value.code == 1008  # the server answers the handshake with HTTP 403
        first.__exit__(None, None, None)
        # the server releases the slot when it notices the disconnect
        client.portal.call(_wait_for_count, hub, 1)
        with client.websocket_connect("/tournaments/demo/ws") as third:
            assert third.receive_json()["type"] == "snapshot"
        second.__exit__(None, None, None)


async def _wait_for_count(hub: FeedHub, expected: int) -> None:
    import asyncio

    for _ in range(1000):
        if hub.count("demo") == expected:
            return
        await asyncio.sleep(0.001)
    raise AssertionError(f"connection count never reached {expected}")


# --- snapshot on connect (FR-024) ---


def test_snapshot_is_sent_on_connect_without_waiting_for_a_tick(env: TournamentEnv) -> None:
    put(env, "alice", "10100")
    put(env, "bob", "9900")
    tick(env)
    with env.client as client, client.websocket_connect("/tournaments/demo/ws?user_id=bob") as ws:
        assert ws.receive_json() == {
            "type": "snapshot",
            "seq": 1,
            "entries": [
                {"rank": 1, "user_id": "alice", "pnl_pct": "1.00"},
                {"rank": 2, "user_id": "bob", "pnl_pct": "-1.00"},
            ],
            "standing": {"rank": 2, "user_id": "bob", "pnl_pct": "-1.00"},
        }


def test_snapshot_standing_is_null_without_a_user_id(env: TournamentEnv) -> None:
    put(env, "alice", "10100")
    tick(env)
    with env.client as client, client.websocket_connect("/tournaments/demo/ws") as ws:
        assert ws.receive_json()["standing"] is None


def test_snapshot_is_limited_to_the_top_20(env: TournamentEnv) -> None:
    for index in range(25):
        put(env, f"user-{index:02d}", str(10000 + index))
    tick(env)
    with env.client as client, client.websocket_connect("/tournaments/demo/ws") as ws:
        assert len(ws.receive_json()["entries"]) == 20


# --- updates on a tick (FR-025), end to end ---


def test_an_update_follows_a_tick_that_changes_the_view(env: TournamentEnv) -> None:
    put(env, "alice", "10000")
    tick(env)
    with env.client as client, client.websocket_connect("/tournaments/demo/ws?user_id=alice") as ws:
        assert ws.receive_json()["type"] == "snapshot"
        put(env, "alice", "10250")
        tick(env)
        publish(env, env.books["demo"])
        assert ws.receive_json() == {
            "type": "update",
            "seq": 2,
            "entries": [{"rank": 1, "user_id": "alice", "pnl_pct": "2.50"}],
            "standing": {"rank": 1, "user_id": "alice", "pnl_pct": "2.50"},
        }


def test_the_leaderboard_task_publishes_to_connections_on_its_tick(
    make_env: Callable[..., TournamentEnv],
) -> None:
    env = make_env(leaderboard_budget=0)
    put(env, "alice", "10000")
    tick(env)
    with env.client as client, client.websocket_connect("/tournaments/demo/ws") as ws:
        ws.receive_json()
        put(env, "alice", "10300")
        # one leaderboard period now elapses: ranking is recomputed and published
        client.portal.call(env.sleep.release_leaderboard)
        message = ws.receive_json()
        assert message["type"] == "update"
        assert message["entries"][0]["pnl_pct"] == "3.00"


# --- client messages (FR-027) ---


def test_a_client_message_is_ignored_and_logged(
    env: TournamentEnv, caplog: pytest.LogCaptureFixture
) -> None:
    put(env, "alice", "10000")
    tick(env)
    with caplog.at_level(logging.INFO, logger="tournament"):
        with env.client as client, client.websocket_connect("/tournaments/demo/ws") as ws:
            ws.receive_json()
            ws.send_text("hello")
            ws.send_bytes(b"\x00\x01")
            put(env, "alice", "10100")
            tick(env)
            publish(env, env.books["demo"])
            assert ws.receive_json()["type"] == "update"
    assert sum("ignored client message" in record.getMessage() for record in caplog.records) == 2


def test_a_message_of_4096_bytes_is_ignored_and_one_of_4097_closes_with_1009(
    env: TournamentEnv,
) -> None:
    with env.client as client, client.websocket_connect("/tournaments/demo/ws") as ws:
        ws.receive_json()
        ws.send_text("a" * 4096)
        ws.send_text("é" * 2048)  # 4096 bytes in UTF-8
        ws.send_bytes(b"b" * 4096)
        ws.send_text("a" * 4097)
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
        assert closed.value.code == 1009


def test_a_text_message_over_4096_bytes_by_utf8_length_closes_with_1009(
    env: TournamentEnv,
) -> None:
    with env.client as client, client.websocket_connect("/tournaments/demo/ws") as ws:
        ws.receive_json()
        ws.send_text("é" * 2049)  # 2049 characters, 4098 bytes
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
        assert closed.value.code == 1009


def test_a_binary_message_over_4096_bytes_closes_with_1009(env: TournamentEnv) -> None:
    with env.client as client, client.websocket_connect("/tournaments/demo/ws") as ws:
        ws.receive_json()
        ws.send_bytes(b"b" * 4097)
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
        assert closed.value.code == 1009


# --- disconnect and shutdown ---


def test_disconnect_releases_the_connection(env: TournamentEnv) -> None:
    with env.client as client:
        hub = hub_of(env)
        with client.websocket_connect("/tournaments/demo/ws") as ws:
            ws.receive_json()
            assert hub.count("demo") == 1
        client.portal.call(_wait_for_count, hub, 0)


def test_hub_shutdown_closes_open_feeds_with_1001(env: TournamentEnv) -> None:
    with env.client as client, client.websocket_connect("/tournaments/demo/ws") as ws:
        ws.receive_json()
        client.portal.call(hub_of(env).shutdown)
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
        assert closed.value.code == 1001
        client.portal.call(_wait_for_count, hub_of(env), 0)


def test_lifespan_shutdown_stops_the_hub_and_the_leaderboard_task(
    make_env: Callable[..., TournamentEnv],
) -> None:
    env = make_env(leaderboard_budget=0)
    with env.client:
        pass
    assert env.sleep.cancelled
    assert not hub_of(env).register(FeedConnection("demo", None))
