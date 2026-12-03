import pytest

from tournament.api.auth import authenticate
from tournament.api.schemas import ApiError


@pytest.mark.parametrize("raw", ["alice", "A", "a-b_C9", "x" * 64])
def test_valid_identity_is_returned(raw: str) -> None:
    assert authenticate(raw) == raw


@pytest.mark.parametrize("raw", [None, "", "a b", "x" * 65, "a\n", "al!ce", "аlice"])
def test_missing_or_malformed_identity_is_unauthenticated(raw: str | None) -> None:
    with pytest.raises(ApiError) as caught:
        authenticate(raw)
    assert caught.value.status_code == 401
    assert caught.value.code == "unauthenticated"
