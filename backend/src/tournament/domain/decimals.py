"""Decimal text formatting for responses (FR-010, research R2)."""

from decimal import ROUND_HALF_UP, Decimal


def format_decimal(value: Decimal) -> str:
    """Exact plain decimal string: no exponent, no trailing zeros (`"5150"`, `"0.05"`)."""
    return format(value.normalize(), "f")


_CENT = Decimal("0.01")


def format_pnl(exact: Decimal) -> str:
    """PnL % as text: 2 decimals, half-up in magnitude, never `"-0.00"` (FR-019, research R2)."""
    rounded = exact.quantize(_CENT, rounding=ROUND_HALF_UP)
    if rounded == 0:
        rounded = abs(rounded)
    return format(rounded, "f")
