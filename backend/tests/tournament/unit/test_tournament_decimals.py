from decimal import Decimal

import pytest

from tournament.domain.decimals import format_decimal, format_pnl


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


@pytest.mark.parametrize(
    ("exact", "text"),
    [
        ("0.485", "0.49"),
        ("0.005", "0.01"),
        ("0.004999", "0.00"),
        ("1.005", "1.01"),
        ("1.004999", "1.00"),
        ("-0.005", "-0.01"),
        ("-1.005", "-1.01"),
        ("-1.004999", "-1.00"),
        ("-0.004", "0.00"),
        ("-0.0049", "0.00"),
        ("0", "0.00"),
        ("-0.0", "0.00"),
        ("12.3", "12.30"),
        ("-0.50", "-0.50"),
        ("2", "2.00"),
    ],
)
def test_format_pnl_is_two_decimals_half_up_without_negative_zero(exact: str, text: str) -> None:
    assert format_pnl(Decimal(exact)) == text
