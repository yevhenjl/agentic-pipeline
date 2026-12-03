"""Ranking and the per-tournament leaderboard book (FR-017 - FR-020, ADR-0001)."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal

from tournament.domain.decimals import format_pnl
from tournament.domain.trading import STARTING_DEPOSIT, Participant

_HUNDRED = Decimal(100)


@dataclass(frozen=True, slots=True)
class RankedEntry:
    rank: int
    user_id: str
    pnl_pct: str
    exact: Decimal


def _equity(participant: Participant, prices: Mapping[str, Decimal]) -> Decimal:
    held = sum((qty * prices[symbol] for symbol, qty in participant.positions.items()), Decimal(0))
    return participant.cash + held


def rank(
    participants: Mapping[str, Participant], prices: Mapping[str, Decimal]
) -> tuple[RankedEntry, ...]:
    """Competition ranking (1, 2, 2, 4) on the exact PnL %, ties ordered by `user_id`."""
    # (equity - 10000) / 10000 * 100 is exactly (equity - 10000) / 100 in decimal arithmetic.
    exact = {
        user: (_equity(participant, prices) - STARTING_DEPOSIT) / _HUNDRED
        for user, participant in participants.items()
    }
    ordered = sorted(exact, key=lambda user: (-exact[user], user))
    entries: list[RankedEntry] = []
    for position, user in enumerate(ordered, start=1):
        tied = bool(entries) and entries[-1].exact == exact[user]
        place = entries[-1].rank if tied else position
        entries.append(RankedEntry(place, user, format_pnl(exact[user]), exact[user]))
    return tuple(entries)


def _displayed(ranking: tuple[RankedEntry, ...]) -> list[tuple[str, int, str]]:
    return [(entry.user_id, entry.rank, entry.pnl_pct) for entry in ranking]


class LeaderboardBook:
    """Participants of one tournament plus the ranking cached on the last tick."""

    def __init__(self, tournament_id: str) -> None:
        self.id = tournament_id
        self.participants: dict[str, Participant] = {}
        self.ranking: tuple[RankedEntry, ...] = ()
        self.seq = 0
        self._by_user: dict[str, RankedEntry] = {}

    def tick(self, prices: Mapping[str, Decimal]) -> None:
        """Recompute the ranking; `seq` grows by 1 only when the displayed ranking changed."""
        ranking = rank(self.participants, prices)
        if _displayed(ranking) != _displayed(self.ranking):
            self.seq += 1
        self.ranking = ranking
        self._by_user = {entry.user_id: entry for entry in ranking}

    def top(self, limit: int) -> tuple[RankedEntry, ...]:
        return self.ranking[:limit]

    def standing(self, user_id: str) -> RankedEntry | None:
        return self._by_user.get(user_id)
