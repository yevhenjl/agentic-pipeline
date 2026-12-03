"""Leaderboard book: the participants of one tournament (ranking comes with the leaderboard)."""

from __future__ import annotations

from tournament.domain.trading import Participant


class LeaderboardBook:
    def __init__(self, tournament_id: str) -> None:
        self.id = tournament_id
        self.participants: dict[str, Participant] = {}
