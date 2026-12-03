"""Real-time feed: per-connection views, a size-1 send slot and the hub (FR-023 - FR-026)."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Any

from tournament.config import FEED_TOP, MAX_CONNECTIONS
from tournament.domain.ranking import LeaderboardBook, RankedEntry

Message = dict[str, Any]


@dataclass(frozen=True, slots=True)
class ViewEntry:
    rank: int
    user_id: str
    pnl_pct: str


@dataclass(frozen=True, slots=True)
class View:
    """What one connection sees: the top 20 and its own standing."""

    entries: tuple[ViewEntry, ...]
    standing: ViewEntry | None


def _view_entry(entry: RankedEntry) -> ViewEntry:
    return ViewEntry(entry.rank, entry.user_id, entry.pnl_pct)


def view_for(ranking: tuple[RankedEntry, ...], user_id: str | None) -> View:
    """Pure: the top 20 and the standing of `user_id` (None without a user or a participant)."""
    standing = None
    if user_id is not None:
        standing = next((_view_entry(e) for e in ranking if e.user_id == user_id), None)
    return View(tuple(_view_entry(e) for e in ranking[:FEED_TOP]), standing)


def _entry_json(entry: ViewEntry) -> dict[str, Any]:
    return {"rank": entry.rank, "user_id": entry.user_id, "pnl_pct": entry.pnl_pct}


def _message(kind: str, seq: int, view: View) -> Message:
    return {
        "type": kind,
        "seq": seq,
        "entries": [_entry_json(entry) for entry in view.entries],
        "standing": None if view.standing is None else _entry_json(view.standing),
    }


class LatestSlot[T]:
    """Holds at most one unsent value; a newer `put` replaces it (FR-026, research R8)."""

    def __init__(self) -> None:
        self._value: T | None = None
        self._closed = False
        self._ready = asyncio.Event()

    @property
    def pending(self) -> T | None:
        return self._value

    def put(self, value: T) -> None:
        self._value = value
        self._ready.set()

    def close(self) -> None:
        self._closed = True
        self._ready.set()

    async def get(self) -> T | None:
        """Wait for the next value; None once the slot is closed and empty."""
        while self._value is None and not self._closed:
            await self._ready.wait()
            self._ready.clear()
        value, self._value = self._value, None
        self._ready.clear()
        return value


class FeedConnection:
    """State of one open feed connection. `last_sent` is None until its snapshot is built."""

    def __init__(self, tournament_id: str, user_id: str | None) -> None:
        self.tournament_id = tournament_id
        self.user_id = user_id
        self.last_sent: View | None = None
        self.slot: LatestSlot[Message] = LatestSlot()


class FeedHub:
    """Registry of open connections and the per-tick diff against what each was last sent."""

    def __init__(self, max_connections: int = MAX_CONNECTIONS) -> None:
        self.max_connections = max_connections
        self._connections: dict[str, set[FeedConnection]] = {}
        self._closed = False

    def count(self, tournament_id: str) -> int:
        return len(self._connections.get(tournament_id, ()))

    def register(self, conn: FeedConnection) -> bool:
        """Check and reserve in one synchronous step, so the cap is exact (research R7)."""
        if self._closed or self.count(conn.tournament_id) >= self.max_connections:
            return False
        self._connections.setdefault(conn.tournament_id, set()).add(conn)
        return True

    def unregister(self, conn: FeedConnection) -> None:
        self._connections.get(conn.tournament_id, set()).discard(conn)

    def snapshot(self, conn: FeedConnection, book: LeaderboardBook) -> Message:
        """Build the snapshot from the cache and mark the connection as live with that view."""
        view = view_for(book.ranking, conn.user_id)
        conn.last_sent = view
        return _message("snapshot", book.seq, view)

    async def publish(self, book: LeaderboardBook) -> None:
        """After a leaderboard tick: queue an update for each live connection whose view changed."""
        for conn in tuple(self._connections.get(book.id, ())):
            if conn.last_sent is None:
                continue
            view = view_for(book.ranking, conn.user_id)
            if view != conn.last_sent:
                conn.slot.put(_message("update", book.seq, view))
                conn.last_sent = view

    def shutdown(self) -> None:
        """Stop accepting connections and wake every sender so it can close its socket."""
        self._closed = True
        for connections in self._connections.values():
            for conn in connections:
                conn.slot.close()
