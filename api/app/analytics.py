"""KPIs, seasonality profiles and chart series computed from a validated sales frame."""

from __future__ import annotations

import calendar
from datetime import date
from typing import Any, Optional

import numpy as np
import pandas as pd

from .forecasting.frequency import FREQUENCIES, SEASON_LENGTH, Frequency
from .forecasting.io import PRODUCTS

PERIOD_NOUN: dict[Frequency, tuple[str, str]] = {
    "hourly": ("hour", "hours"),
    "daily": ("day", "days"),
    "weekly": ("week", "weeks"),
    "monthly": ("month", "months"),
}
WEEKDAYS = list(calendar.day_name)  # Monday first, matching DatetimeIndex.dayofweek
MONTHS = list(calendar.month_name)[1:]


class AnalyticsError(ValueError):
    """The request cannot be answered for this dataset (message is safe to show to users)."""


def _r(x: float) -> float:
    return round(float(x), 4)


def column_summary(frame: pd.DataFrame) -> list[dict[str, Any]]:
    return [
        {
            "category": c,
            "total": _r(frame[c].sum()),
            "mean": _r(frame[c].mean()),
            "min": _r(frame[c].min()),
            "max": _r(frame[c].max()),
            "zero_periods": int((frame[c] == 0).sum()),
        }
        for c in PRODUCTS
    ]


# ---------------------------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------------------------


def _growth(frame: pd.DataFrame, freq: Frequency) -> tuple[Optional[dict[str, Any]], Optional[str]]:
    """Total units in the last season (7 days, 12 months, ...) against the season before it."""
    n = SEASON_LENGTH[freq]
    singular, plural = PERIOD_NOUN[freq]
    if len(frame) < 2 * n:
        return None, f"Needs at least {2 * n} {plural} of data, got {len(frame)}."
    totals = frame.sum(axis=1)
    cur, prev = totals.iloc[-n:], totals.iloc[-2 * n : -n]
    cur_units, prev_units = float(cur.sum()), float(prev.sum())
    return {
        "label": f"Last {n} {plural} vs previous {n} {plural}",
        "current_start": cur.index[0],
        "current_end": cur.index[-1],
        "current_units": _r(cur_units),
        "previous_start": prev.index[0],
        "previous_end": prev.index[-1],
        "previous_units": _r(prev_units),
        "growth_pct": _r((cur_units - prev_units) / prev_units * 100) if prev_units else None,
    }, None


def _daily_totals(frame: pd.DataFrame) -> pd.DataFrame:
    """Sum hourly rows into calendar days (only days that have data)."""
    return frame.groupby(frame.index.normalize()).sum()


def _profile(frame: pd.DataFrame, keys: np.ndarray, labels: list[str], offset: int) -> list[dict[str, Any]]:
    grouped = frame.groupby(keys)
    means, counts = grouped.mean(), grouped.size()
    totals = frame.sum(axis=1).groupby(keys).mean()
    return [
        {
            "key": int(k),
            "label": labels[int(k) - offset],
            "periods": int(counts[k]),
            "total": _r(totals[k]),
            "by_category": {c: _r(means.at[k, c]) for c in PRODUCTS},
        }
        for k in means.index
    ]


def seasonality(frame: pd.DataFrame, freq: Frequency) -> list[dict[str, Any]]:
    profiles: list[dict[str, Any]] = []
    if freq == "hourly":
        profiles.append({
            "kind": "hour",
            "unit_label": "Average units per hour",
            "buckets": _profile(frame, frame.index.hour.to_numpy(), [f"{h:02d}:00" for h in range(24)], 0),
        })
    if freq in ("hourly", "daily"):
        days = _daily_totals(frame) if freq == "hourly" else frame
        profiles.append({
            "kind": "weekday",
            "unit_label": "Average units per day",
            "buckets": _profile(days, days.index.dayofweek.to_numpy(), WEEKDAYS, 0),
        })
        profiles.append({
            "kind": "month",
            "unit_label": "Average units per day",
            "buckets": _profile(days, days.index.month.to_numpy(), MONTHS, 1),
        })
    else:
        noun = PERIOD_NOUN[freq][0]
        profiles.append({
            "kind": "month",
            "unit_label": f"Average units per {noun}" + (" (by month of the week's end date)" if freq == "weekly" else ""),
            "buckets": _profile(frame, frame.index.month.to_numpy(), MONTHS, 1),
        })
    return profiles


def summary(frame: pd.DataFrame, freq: Frequency) -> dict[str, Any]:
    by_cat = frame.sum()
    total = float(by_cat.sum())
    shares = [
        {"category": c, "units": _r(by_cat[c]), "share": _r(by_cat[c] / total) if total else 0.0}
        for c in PRODUCTS
    ]
    shares.sort(key=lambda s: s["units"], reverse=True)
    growth, reason = _growth(frame, freq)
    singular = PERIOD_NOUN[freq][0]
    return {
        "kpis": {
            "total_units": _r(total),
            "growth": growth,
            "growth_unavailable_reason": reason,
            "top_category": shares[0],
            "share_by_category": shares,
            "average_per_period": {"value": _r(total / len(frame)), "label": f"Average units per {singular}"},
        },
        "seasonality": seasonality(frame, freq),
    }


# ---------------------------------------------------------------------------------------------
# Series
# ---------------------------------------------------------------------------------------------


def _bucket(index: pd.DatetimeIndex, agg: Frequency) -> pd.DatetimeIndex:
    day = index.normalize()
    if agg == "daily":
        return day
    if agg == "weekly":  # weeks end on Sunday, like the sample weekly file
        return day + pd.to_timedelta((6 - day.dayofweek) % 7, unit="D")
    return day + pd.offsets.MonthEnd(0)  # month-end date


def _expected_count(buckets: pd.DatetimeIndex, source: Frequency, agg: Frequency) -> np.ndarray:
    per_day = 24 if source == "hourly" else 1
    if agg == "daily":
        days = np.ones(len(buckets))
    elif agg == "weekly":
        days = np.full(len(buckets), 7)
    else:
        days = buckets.days_in_month.to_numpy()
    return days * per_day


def series(
    frame: pd.DataFrame,
    source: Frequency,
    category: Optional[str],
    start: Optional[date],
    end: Optional[date],
    agg: Optional[Frequency],
) -> dict[str, Any]:
    agg = agg or source
    if FREQUENCIES.index(agg) < FREQUENCIES.index(source):
        raise AnalyticsError(f"Cannot aggregate {source} data to {agg}: choose {source} or a coarser frequency.")
    if source == "weekly" and agg == "monthly":
        raise AnalyticsError("Weekly data cannot be aggregated to months because weeks span month boundaries.")
    if start and end and start > end:
        raise AnalyticsError("start must be on or before end.")

    data = frame
    if start:
        data = data[data.index >= pd.Timestamp(start)]
    if end:
        data = data[data.index < pd.Timestamp(end) + pd.Timedelta(days=1)]
    cols = [category] if category and category != "total" else list(PRODUCTS)
    table = data[cols].copy()
    if category is None or category == "total":
        table["total"] = data[list(PRODUCTS)].sum(axis=1)
    if category == "total":
        table = table[["total"]]

    partial: list[pd.Timestamp] = []
    if agg != source and len(table):
        keys = _bucket(table.index, agg)
        grouped = table.groupby(keys)
        counts = grouped.size()
        table = grouped.sum()
        expected = _expected_count(counts.index, source, agg)
        partial = list(counts.index[counts.to_numpy() < expected])

    return {
        "frequency": agg,
        "source_frequency": source,
        "start": table.index[0] if len(table) else None,
        "end": table.index[-1] if len(table) else None,
        "dates": list(table.index),
        "series": {c: [_r(v) for v in table[c].to_numpy()] for c in table.columns},
        "partial_periods": partial,
    }
