from decimal import Decimal

import pytest

from tournament.domain.decimals import format_decimal


@pytest.mark.parametrize(
    ("value", "text"),
    [
        (Decimal("5150.00"), "5150"),
        (Decimal("0.050"), "0.05"),
        (Decimal("0.000"), "0"),
        (Decimal("5149.9999"), "5149.9999"),
        (Decimal("1E+2"), "100"),
        (Decimal("1E-8"), "0.00000001"),
        (Decimal("97000"), "97000"),
        (Decimal("-0.50"), "-0.5"),
    ],
)
def test_format_decimal_is_plain_without_trailing_zeros(value: Decimal, text: str) -> None:
    assert format_decimal(value) == text
