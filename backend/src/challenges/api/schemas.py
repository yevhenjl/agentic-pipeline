"""HTTP boundary models. Amounts leave the service as decimal strings (FR-025)."""

from __future__ import annotations

from decimal import Decimal

from pydantic import BaseModel

from challenges.domain.engine import ChallengeProgress


class ApiError(Exception):
    """Business-rule rejection rendered as {code, detail} (FR-027)."""

    def __init__(
        self, status_code: int, code: str, detail: str, headers: dict[str, str] | None = None
    ) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.code = code
        self.detail = detail
        self.headers = headers


class ErrorOut(BaseModel):
    code: str
    detail: str


def decimal_str(value: Decimal) -> str:
    # Fixed-point notation, scale preserved, no rounding (research R10).
    return format(value, "f")


class ChallengeOut(BaseModel):
    rule_id: str
    progress: str
    target: str
    completed: bool

    @classmethod
    def from_domain(cls, item: ChallengeProgress) -> ChallengeOut:
        return cls(
            rule_id=item.rule_id,
            progress=decimal_str(item.progress),
            target=decimal_str(item.target),
            completed=item.completed,
        )
