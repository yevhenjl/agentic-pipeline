"""Window keys: UTC calendar days and ISO weeks starting Monday 00:00 UTC (D1)."""

from datetime import UTC, datetime

from challenges.domain.rules import Window


def window_key(ts: datetime, window: Window) -> str:
    utc = ts.astimezone(UTC)
    if window is Window.DAY:
        return f"day:{utc.date().isoformat()}"
    iso_year, iso_week, _ = utc.isocalendar()
    return f"week:{iso_year}-W{iso_week:02d}"
