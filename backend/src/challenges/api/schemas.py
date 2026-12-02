"""HTTP boundary models. Amounts leave the service as decimal strings (FR-025)."""

from __future__ import annotations

import re
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Any

from pydantic import AfterValidator, AwareDatetime, BaseModel, BeforeValidator, ConfigDict, Field

from challenges.domain.engine import ChallengeProgress, Reward
from challenges.domain.events import TradeEvent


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


# At most 12 integer and 8 fractional digits keep window sums inside the default 28-digit
# decimal context, so engine arithmetic never rounds (research R13, constitution I).
# [0-9] rather than \d: \d also matches non-ASCII digits.
_AMOUNT = re.compile(r"-?[0-9]{1,12}(\.[0-9]{1,8})?")


def _decimal_from_json_string(value: Any) -> Decimal:
    # JSON numbers would arrive as binary floats; only strings are accepted (D16, research R3).
    if not isinstance(value, str):
        raise ValueError("must be a decimal string, not a JSON number")
    if not _AMOUNT.fullmatch(value):
        raise ValueError("must be a plain decimal with <= 12 integer and <= 8 fractional digits")
    return Decimal(value)


def _iso_datetime_string(value: Any) -> datetime:
    # Pydantic would also accept unix timestamps; the contract requires ISO 8601 (D16).
    if not isinstance(value, str):
        raise ValueError("must be an ISO 8601 string")
    try:
        return datetime.fromisoformat(value)
    except ValueError as exc:
        raise ValueError("must be an ISO 8601 datetime") from exc


def _positive(value: Decimal) -> Decimal:
    if value <= 0:
        raise ValueError("must be positive")
    return value


DecimalString = Annotated[Decimal, BeforeValidator(_decimal_from_json_string)]


class EventIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    event_id: str = Field(min_length=1)
    user_id: str = Field(min_length=1)
    type: str = Field(min_length=1)
    pnl: DecimalString
    volume: Annotated[DecimalString, AfterValidator(_positive)]
    ts: Annotated[AwareDatetime, BeforeValidator(_iso_datetime_string)]

    def to_domain(self) -> TradeEvent:
        return TradeEvent(
            event_id=self.event_id,
            user_id=self.user_id,
            type=self.type,
            pnl=self.pnl,
            volume=self.volume,
            ts=self.ts,
        )


class RewardOut(BaseModel):
    rule_id: str
    user_id: str
    window_key: str | None
    event_id: str

    @classmethod
    def from_domain(cls, reward: Reward) -> RewardOut:
        return cls(
            rule_id=reward.rule_id,
            user_id=reward.user_id,
            window_key=reward.window_key,
            event_id=reward.event_id,
        )


class EventsResponse(BaseModel):
    rewards: list[RewardOut]
    duplicate: bool
