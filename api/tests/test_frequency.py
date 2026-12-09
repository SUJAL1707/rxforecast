import pandas as pd
import pytest

from app.forecasting.frequency import FrequencyError, detect_frequency, future_index
from app.forecasting.io import load_sales_csv


@pytest.mark.parametrize(
    "name, expected",
    [
        ("saleshourly.csv", "hourly"),
        ("salesdaily.csv", "daily"),
        ("salesweekly.csv", "weekly"),
        ("salesmonthly.csv", "monthly"),
    ],
)
def test_detects_sample_files(data_dir, name, expected):
    df = load_sales_csv(data_dir / name)
    assert detect_frequency(df.index) == expected


@pytest.mark.parametrize(
    "freq, expected",
    [("h", "hourly"), ("D", "daily"), ("W-SUN", "weekly"), ("ME", "monthly"), ("MS", "monthly")],
)
def test_detects_regular_ranges(freq, expected):
    assert detect_frequency(pd.date_range("2020-01-01", periods=40, freq=freq)) == expected


def test_median_ignores_occasional_gaps():
    idx = pd.date_range("2020-01-01", periods=30, freq="D").delete([5, 6, 7, 20])
    assert detect_frequency(idx) == "daily"


def test_unsupported_gap_is_rejected():
    with pytest.raises(FrequencyError, match="not hourly, daily, weekly or monthly"):
        detect_frequency(pd.date_range("2020-01-01", periods=10, freq="QE"))


def test_needs_two_timestamps():
    with pytest.raises(FrequencyError, match="At least 2"):
        detect_frequency(pd.DatetimeIndex(["2020-01-01"]))


def test_unsorted_is_rejected():
    with pytest.raises(FrequencyError, match="sorted"):
        detect_frequency(pd.DatetimeIndex(["2020-01-02", "2020-01-01"]))


def test_future_index_month_end():
    idx = pd.date_range("2019-01-31", periods=3, freq="ME")
    assert list(future_index(idx, "monthly", 2)) == [pd.Timestamp("2019-04-30"), pd.Timestamp("2019-05-31")]


def test_future_index_weekly_and_hourly():
    weekly = pd.date_range("2019-10-06", periods=3, freq="W-SUN")
    assert future_index(weekly, "weekly", 1)[0] == pd.Timestamp("2019-10-27")
    hourly = pd.date_range("2019-10-08 18:00", periods=2, freq="h")
    assert future_index(hourly, "hourly", 1)[0] == pd.Timestamp("2019-10-08 20:00")
