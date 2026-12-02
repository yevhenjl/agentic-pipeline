"""Auth stubs (research R12). Replace these two dependencies with real authentication."""

from typing import Annotated

from fastapi import Header

from challenges.api.schemas import ApiError

TRADING_SYSTEM_CALLER = "trading-system"


def get_current_user(x_user_id: Annotated[str | None, Header()] = None) -> str:
    if not x_user_id:
        raise ApiError(401, "unauthenticated", "no authenticated user")
    return x_user_id


def get_current_caller() -> str:
    return TRADING_SYSTEM_CALLER
