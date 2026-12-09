"""Detect the sampling frequency of a series and build future timestamps."""

from __future__ import annotations

from typing import Literal

import pandas as pd

Frequency = Literal["hourly", "daily", "weekly", "monthly"]
FREQUENCIES: tuple[Frequency, ...] = ("hourly", "daily", "weekly", "monthly")

# Seasonal period used by every model: a day of hours, a week of days, a year of weeks or months.
SEASON_LENGTH: dict[Frequency, int] = {"hourly": 24, "daily": 7, "weekly": 52, "monthly": 12}

# Accepted median gap per frequency, as (min, max) inclusive.
_GAP_RANGES: dict[Frequency, tuple[pd.Timedelta, pd.Timedelta]] = {
    "hourly": (pd.Timedelta(minutes=30), pd.Timedelta(hours=2)),
    "daily": (pd.Timedelta(hours=20), pd.Timedelta(hours=28)),
    "weekly": (pd.Timedelta(days=6), pd.Timedelta(days=8)),
    "monthly": (pd.Timedelta(days=27), pd.Timedelta(days=32)),
}


class FrequencyError(ValueError):
    """The timestamps do not match any supported frequency."""


def detect_frequency(index: pd.DatetimeIndex) -> Frequency:
    """Classify a sorted DatetimeIndex as hourly, daily, weekly or monthly by its median gap."""
    if not isinstance(index, pd.DatetimeIndex):
        raise FrequencyError("Expected a DatetimeIndex.")
    if len(index) < 2:
        raise FrequencyError("At least 2 timestamps are needed to detect the frequency.")
    if not index.is_monotonic_increasing:
        raise FrequencyError("Timestamps must be sorted in increasing order.")

    median_gap = pd.Series(index).diff().dropna().median()
    for freq, (lo, hi) in _GAP_RANGES.items():
        if lo <= median_gap <= hi:
            return freq
    raise FrequencyError(
        f"Median gap between timestamps is {median_gap}, which is not hourly, daily, weekly "
        f"or monthly."
    )


def future_index(index: pd.DatetimeIndex, freq: Frequency, horizon: int) -> pd.DatetimeIndex:
    """Timestamps for the ``horizon`` periods after the last timestamp in ``index``."""
    last = index[-1]
    steps = range(1, horizon + 1)
    if freq == "hourly":
        return pd.DatetimeIndex([last + pd.Timedelta(hours=k) for k in steps])
    if freq == "daily":
        return pd.DatetimeIndex([last + pd.Timedelta(days=k) for k in steps])
    if freq == "weekly":
        return pd.DatetimeIndex([last + pd.Timedelta(weeks=k) for k in steps])
    # Monthly: keep month-end dates on month ends (Jan 31 -> Feb 28), otherwise keep the day.
    if bool(index.is_month_end.all()):
        return pd.DatetimeIndex([last + pd.offsets.MonthEnd(k) for k in steps])
    return pd.DatetimeIndex([last + pd.DateOffset(months=k) for k in steps])
