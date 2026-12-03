"""In-memory idempotency records (FR-013, ADR-0002): no I/O, unbounded, no expiry."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal

Scope = tuple[str, str]  # (tournament_id, user_id)
Fingerprint = tuple[str, str, Decimal]  # (symbol, side, normalised qty)


@dataclass(frozen=True, slots=True)
class Replay:
    """The stored response of the first attempt with this key."""

    status: int
    body: dict[str, str]


@dataclass(frozen=True, slots=True)
class Conflict:
    """The key was used for a different trade."""


@dataclass(frozen=True, slots=True)
class _Record:
    fingerprint: Fingerprint
    status: int
    body: dict[str, str]


class IdempotencyStore:
    def __init__(self) -> None:
        self._records: dict[tuple[Scope, str], _Record] = {}

    def lookup(self, scope: Scope, key: str, fingerprint: Fingerprint) -> Replay | Conflict | None:
        record = self._records.get((scope, key))
        if record is None:
            return None
        if record.fingerprint != fingerprint:
            return Conflict()
        return Replay(record.status, dict(record.body))

    def store(
        self, scope: Scope, key: str, fingerprint: Fingerprint, status: int, body: dict[str, str]
    ) -> None:
        self._records[(scope, key)] = _Record(fingerprint, status, dict(body))
