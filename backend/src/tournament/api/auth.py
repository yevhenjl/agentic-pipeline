"""Auth stub: the single seam to replace with real authentication (A2, research R1)."""

import re

from tournament.api.schemas import USER_ID_PATTERN, ApiError

_USER_ID = re.compile(USER_ID_PATTERN)


def authenticate(raw_user_id: str | None) -> str:
    """Return the acting user from the raw identity header or raise 401 `unauthenticated`."""
    if raw_user_id is None or _USER_ID.fullmatch(raw_user_id) is None:
        raise ApiError(401, "unauthenticated", "missing or invalid user identity")
    return raw_user_id
