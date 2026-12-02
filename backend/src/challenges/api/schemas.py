"""HTTP boundary models. Amounts leave the service as decimal strings (FR-025)."""

from __future__ import annotations

from decimal import Decimal, InvalidOperation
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


def _decimal_from_json_string(value: Any) -> Decimal:
    # JSON numbers would arrive as binary floats; only strings are accepted (D16, research R3).
    if not isinstance(value, str):
        raise ValueError("must be a decimal string, not a JSON number")
    try:
        parsed = Decimal(value)
    except InvalidOperation as exc:
        raise ValueError("not a decimal") from exc
    if not parsed.is_finite():
        raise ValueError("must be finite")
    return parsed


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
    ts: AwareDatetime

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
