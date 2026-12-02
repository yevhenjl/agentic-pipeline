from datetime import UTC, datetime, timedelta, timezone

from challenges.domain.rules import Window
from challenges.domain.windows import window_key


def test_day_key_is_utc_calendar_date() -> None:
    assert window_key(datetime(2026, 12, 2, 10, 0, tzinfo=UTC), Window.DAY) == "day:2026-12-02"


def test_week_key_is_iso_year_and_zero_padded_week() -> None:
    assert window_key(datetime(2026, 12, 2, 10, 0, tzinfo=UTC), Window.WEEK) == "week:2026-W49"
    assert window_key(datetime(2026, 1, 5, 0, 0, tzinfo=UTC), Window.WEEK) == "week:2026-W02"


def test_day_rolls_over_at_utc_midnight() -> None:
    last_second = datetime(2026, 12, 2, 23, 59, 59, tzinfo=UTC)
    midnight = datetime(2026, 12, 3, 0, 0, 0, tzinfo=UTC)
    assert window_key(last_second, Window.DAY) == "day:2026-12-02"
    assert window_key(midnight, Window.DAY) == "day:2026-12-03"


def test_week_rolls_over_at_monday_utc_midnight() -> None:
    sunday_last_second = datetime(2026, 12, 6, 23, 59, 59, tzinfo=UTC)
    monday_midnight = datetime(2026, 12, 7, 0, 0, 0, tzinfo=UTC)
    assert window_key(sunday_last_second, Window.WEEK) == "week:2026-W49"
    assert window_key(monday_midnight, Window.WEEK) == "week:2026-W50"


def test_non_utc_offset_is_converted_to_utc_before_bucketing() -> None:
    plus_three = timezone(timedelta(hours=3))
    # 01:30 at +03:00 is 22:30 UTC on the previous day.
    ts = datetime(2026, 12, 3, 1, 30, tzinfo=plus_three)
    assert window_key(ts, Window.DAY) == "day:2026-12-02"


def test_week_key_uses_iso_year_at_year_boundary() -> None:
    assert window_key(datetime(2027, 1, 1, 12, 0, tzinfo=UTC), Window.WEEK) == "week:2026-W53"
