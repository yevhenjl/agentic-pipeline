"""Decimal text formatting for responses (FR-010, research R2)."""

from decimal import Decimal


def format_decimal(value: Decimal) -> str:
    """Exact plain decimal string: no exponent, no trailing zeros (`"5150"`, `"0.05"`)."""
    return format(value.normalize(), "f")
