from __future__ import annotations

import asyncio
from decimal import Decimal

import pytest

from tournament.api.feed import (
    FeedConnection,
    FeedHub,
    LatestSlot,
    View,
    ViewEntry,
    view_for,
)
from tournament.domain.ranking import LeaderboardBook, rank
from tournament.domain.trading import Participant

pytestmark = pytest.mark.anyio

PRICES = {"BTCUSDT": Decimal("97000"), "ETHUSDT": Decimal("3500")}


def book_of(**cash: str) -> LeaderboardBook:
    book = LeaderboardBook("demo")
    for user, amount in cash.items():
        book.participants[user.replace("_", "-")] = Participant(Decimal(amount))
    book.tick(PRICES)
    return book


def live(hub: FeedHub, book: LeaderboardBook, user_id: str | None = None) -> FeedConnection:
    """A connection registered and already sent its snapshot, as the endpoint does."""
    conn = FeedConnection(book.id, user_id)
    assert hub.register(conn)
    hub.snapshot(conn, book)
    return conn


# --- view_for ---


def test_view_has_the_top_20_and_no_standing_without_a_user() -> None:
    ranking = rank({f"u{i:02d}": Participant(Decimal(10000 + i)) for i in range(25)}, PRICES)
    view = view_for(ranking, None)
    assert len(view.entries) == 20
    assert view.entries[0] == ViewEntry(1, "u24", "0.24")
    assert view.standing is None


def test_view_standing_is_the_users_entry_even_outside_the_top_20() -> None:
    ranking = rank({f"u{i:02d}": Participant(Decimal(10000 + i)) for i in range(25)}, PRICES)
    assert view_for(ranking, "u00").standing == ViewEntry(25, "u00", "0.00")


def test_view_standing_is_none_for_a_non_participant() -> None:
    ranking = rank({"alice": Participant(Decimal(10000))}, PRICES)
    assert view_for(ranking, "ghost").standing is None


def test_views_compare_equal_when_the_displayed_values_are_equal() -> None:
    first = rank({"alice": Participant(Decimal("10000.001"))}, PRICES)
    second = rank({"alice": Participant(Decimal("10000.002"))}, PRICES)
    assert view_for(first, None) == view_for(second, None)


# --- LatestSlot ---


async def test_slot_get_waits_for_a_value() -> None:
    slot: LatestSlot[str] = LatestSlot()
    getter = asyncio.create_task(slot.get())
    await asyncio.sleep(0)
    assert not getter.done()
    slot.put("a")
    assert await getter == "a"


async def test_slot_newer_value_replaces_an_unsent_older_one() -> None:
    slot: LatestSlot[str] = LatestSlot()
    slot.put("a")
    slot.put("b")
    slot.put("c")
    assert await slot.get() == "c"
    assert slot.pending is None


async def test_slot_get_returns_none_once_closed_and_empty() -> None:
    slot: LatestSlot[str] = LatestSlot()
    getter = asyncio.create_task(slot.get())
    await asyncio.sleep(0)
    slot.close()
    assert await getter is None


# --- hub: snapshot, connection cap ---


def test_snapshot_message_carries_the_current_seq_top_and_standing() -> None:
    book = book_of(alice="10100", bob="9900")
    hub = FeedHub(max_connections=10)
    conn = FeedConnection("demo", "bob")
    assert hub.register(conn)
    assert hub.snapshot(conn, book) == {
        "type": "snapshot",
        "seq": 1,
        "entries": [
            {"rank": 1, "user_id": "alice", "pnl_pct": "1.00"},
            {"rank": 2, "user_id": "bob", "pnl_pct": "-1.00"},
        ],
        "standing": {"rank": 2, "user_id": "bob", "pnl_pct": "-1.00"},
    }


def test_snapshot_of_an_empty_tournament_has_seq_zero_and_no_standing() -> None:
    book = LeaderboardBook("demo")
    hub = FeedHub(max_connections=10)
    conn = FeedConnection("demo", None)
    hub.register(conn)
    assert hub.snapshot(conn, book) == {
        "type": "snapshot",
        "seq": 0,
        "entries": [],
        "standing": None,
    }


def test_the_connection_beyond_the_cap_is_refused_and_a_closed_one_frees_a_slot() -> None:
    hub = FeedHub(max_connections=2)
    first, second, third = (FeedConnection("demo", None) for _ in range(3))
    assert hub.register(first)
    assert hub.register(second)
    assert not hub.register(third)
    assert hub.count("demo") == 2
    hub.unregister(first)
    assert hub.count("demo") == 1
    assert hub.register(third)


def test_the_cap_is_counted_per_tournament() -> None:
    hub = FeedHub(max_connections=1)
    assert hub.register(FeedConnection("demo", None))
    assert hub.register(FeedConnection("other", None))


def test_unregister_twice_is_harmless() -> None:
    hub = FeedHub(max_connections=1)
    conn = FeedConnection("demo", None)
    hub.register(conn)
    hub.unregister(conn)
    hub.unregister(conn)
    assert hub.count("demo") == 0


# --- hub: publish on a tick ---


async def test_publish_sends_an_update_with_the_current_seq_when_the_view_changed() -> None:
    book = book_of(alice="10000", bob="9900")
    hub = FeedHub(max_connections=10)
    conn = live(hub, book, "bob")
    book.participants["bob"] = Participant(Decimal("10200"))
    book.tick(PRICES)
    await hub.publish(book)
    assert conn.slot.pending == {
        "type": "update",
        "seq": book.seq,
        "entries": [
            {"rank": 1, "user_id": "bob", "pnl_pct": "2.00"},
            {"rank": 2, "user_id": "alice", "pnl_pct": "0.00"},
        ],
        "standing": {"rank": 1, "user_id": "bob", "pnl_pct": "2.00"},
    }


async def test_publish_sends_nothing_when_nothing_changed() -> None:
    book = book_of(alice="10000")
    hub = FeedHub(max_connections=10)
    conn = live(hub, book)
    book.tick(PRICES)
    await hub.publish(book)
    assert conn.slot.pending is None


async def test_trades_and_price_changes_between_ticks_send_nothing() -> None:
    book = book_of(alice="10000")
    hub = FeedHub(max_connections=10)
    conn = live(hub, book)
    # Participants and prices change but no leaderboard tick ran: publish is only run by a tick.
    book.participants["alice"] = Participant(Decimal("12000"))
    assert conn.slot.pending is None


async def test_a_change_outside_the_view_sends_nothing() -> None:
    crowd = {f"u{i:02d}": str(10000 + i) for i in range(30)}
    book = book_of(**crowd)
    hub = FeedHub(max_connections=10)
    anonymous = live(hub, book)
    book.participants["u00"] = Participant(Decimal("9000"))  # rank 30 -> still 30, below the top 20
    book.tick(PRICES)
    assert book.seq == 2
    await hub.publish(book)
    assert anonymous.slot.pending is None


async def test_a_change_of_the_standing_alone_sends_an_update_to_that_user_only() -> None:
    crowd = {f"u{i:02d}": str(10000 + i) for i in range(30)}
    book = book_of(**crowd)
    hub = FeedHub(max_connections=10)
    anonymous = live(hub, book)
    owner = live(hub, book, "u00")
    book.participants["u00"] = Participant(Decimal("9000"))
    book.tick(PRICES)
    await hub.publish(book)
    assert anonymous.slot.pending is None
    assert owner.slot.pending is not None
    assert owner.slot.pending["standing"] == {"rank": 30, "user_id": "u00", "pnl_pct": "-10.00"}


async def test_a_second_publish_without_a_further_change_sends_nothing_more() -> None:
    book = book_of(alice="10000")
    hub = FeedHub(max_connections=10)
    conn = live(hub, book)
    book.participants["alice"] = Participant(Decimal("10100"))
    book.tick(PRICES)
    await hub.publish(book)
    assert await conn.slot.get() is not None
    await hub.publish(book)
    assert conn.slot.pending is None


async def test_a_blocked_consumer_gets_only_the_newest_of_three_changes() -> None:
    book = book_of(alice="10000")
    hub = FeedHub(max_connections=10)
    conn = live(hub, book)
    for amount in ("10100", "10200", "10300"):
        book.participants["alice"] = Participant(Decimal(amount))
        book.tick(PRICES)
        await hub.publish(book)
    message = await conn.slot.get()
    assert message is not None
    assert message["entries"][0]["pnl_pct"] == "3.00"
    assert message["seq"] == book.seq
    assert conn.slot.pending is None


async def test_publish_only_reaches_connections_of_that_tournament() -> None:
    book = book_of(alice="10000")
    other = LeaderboardBook("other")
    hub = FeedHub(max_connections=10)
    bystander = live(hub, other)
    live(hub, book)
    book.participants["alice"] = Participant(Decimal("10100"))
    book.tick(PRICES)
    await hub.publish(book)
    assert bystander.slot.pending is None


async def test_publish_skips_a_connection_that_has_not_received_its_snapshot_yet() -> None:
    book = book_of(alice="10000")
    hub = FeedHub(max_connections=10)
    conn = FeedConnection("demo", None)
    hub.register(conn)  # reserved, handshake not finished
    book.participants["alice"] = Participant(Decimal("10100"))
    book.tick(PRICES)
    await hub.publish(book)
    assert conn.slot.pending is None
    assert conn.last_sent is None


def test_snapshot_remembers_the_view_sent() -> None:
    book = book_of(alice="10000")
    hub = FeedHub(max_connections=10)
    conn = live(hub, book)
    assert conn.last_sent == View((ViewEntry(1, "alice", "0.00"),), None)


# --- shutdown ---


async def test_shutdown_closes_every_slot_and_refuses_new_connections() -> None:
    book = book_of(alice="10000")
    hub = FeedHub(max_connections=10)
    conn = live(hub, book)
    getter = asyncio.create_task(conn.slot.get())
    await asyncio.sleep(0)
    hub.shutdown()
    assert await getter is None
    assert not hub.register(FeedConnection("demo", None))
