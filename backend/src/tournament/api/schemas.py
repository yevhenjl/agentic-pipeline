"""HTTP schemas: strict input at the boundary, plain-string decimals on the wire (D7, D12, D13)."""

from __future__ import annotations

from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, StringConstraints, field_validator

USER_ID_PATTERN = r"^[A-Za-z0-9_-]{1,64}$"
TOURNAMENT_ID_PATTERN = r"^[a-z0-9][a-z0-9-]{0,63}$"
SYMBOL_PATTERN = r"^[A-Z0-9]{1,20}$"
IDEMPOTENCY_KEY_PATTERN = r"^[A-Za-z0-9_-]{8,64}$"
QTY_PATTERN = r"^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$"

UserId = Annotated[str, StringConstraints(strict=True, pattern=USER_ID_PATTERN)]
Symbol = Annotated[str, StringConstraints(strict=True, pattern=SYMBOL_PATTERN)]
Qty = Annotated[str, StringConstraints(strict=True, pattern=QTY_PATTERN)]


class ApiError(Exception):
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


class TradeIn(BaseModel):
    """Unknown extra fields are ignored (pydantic default)."""

    user_id: UserId
    symbol: Symbol
    side: Literal["buy", "sell"]
    qty: Qty

    @field_validator("qty")
    @classmethod
    def _positive(cls, value: str) -> str:
        if Decimal(value) <= 0:
            raise ValueError("qty must be greater than 0")
        return value

    def qty_decimal(self) -> Decimal:
        return Decimal(self.qty)


class TradeOut(BaseModel):
    trade_id: str
    symbol: str
    side: Literal["buy", "sell"]
    qty: str
    price: str
    cash: str
    position: str


class EntryOut(BaseModel):
    rank: int
    user_id: str
    pnl_pct: str


class LeaderboardOut(BaseModel):
    seq: int
    entries: list[EntryOut]
    standing: EntryOut | None
