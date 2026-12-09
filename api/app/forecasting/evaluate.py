"""Rolling-origin backtesting and error metrics.

Folds use an expanding training window. The test windows are consecutive, do not overlap, are
each ``horizon`` long and end at the last observation. For fold i of k (0-based) on a series of
length n: train = y[: n - (k - i) * horizon], test = the next ``horizon`` points.

Metrics per fold:
- MAE, RMSE
- sMAPE in percent (0-200): mean of 200 * |y - f| / (|y| + |f|), with 0/0 terms counted as 0.
  MAPE is not used because the data contains zeros.
- MASE: MAE divided by the in-sample MAE of the seasonal naive forecast on that fold's training
  data (Hyndman & Koehler 2006). Below 1 means more accurate than the in-sample seasonal naive
  one-season-ahead forecast. Undefined (None) when that scale is 0.
- coverage_80: share of test points inside the 80% interval.

Each metric is reported as the mean over folds. The best model is the one with the lowest mean
MASE among models that produced a forecast for every fold.
"""

from __future__ import annotations

import math
import time
from dataclasses import asdict, dataclass, field
from typing import Any, Iterable

import numpy as np
import pandas as pd

from .frequency import SEASON_LENGTH, Frequency
from .models import ForecastError, ForecastModel, InsufficientDataError, ModelUnavailableError

METRICS = ("mae", "rmse", "smape", "mase", "coverage_80")


def mae(actual: np.ndarray, forecast: np.ndarray) -> float:
    return float(np.mean(np.abs(actual - forecast)))


def rmse(actual: np.ndarray, forecast: np.ndarray) -> float:
    return float(np.sqrt(np.mean((actual - forecast) ** 2)))


def smape(actual: np.ndarray, forecast: np.ndarray) -> float:
    actual, forecast = np.asarray(actual, dtype=float), np.asarray(forecast, dtype=float)
    denom = np.abs(actual) + np.abs(forecast)
    terms = np.zeros_like(denom)
    nonzero = denom > 0
    terms[nonzero] = 200.0 * np.abs(actual - forecast)[nonzero] / denom[nonzero]
    return float(np.mean(terms))


def seasonal_naive_scale(train: np.ndarray, season_length: int) -> float:
    """In-sample MAE of the seasonal naive forecast: mean |y_t - y_{t-m}|."""
    train = np.asarray(train, dtype=float)
    if len(train) <= season_length:
        raise InsufficientDataError(
            f"MASE needs more than {season_length} training points, got {len(train)}."
        )
    return float(np.mean(np.abs(train[season_length:] - train[:-season_length])))


def mase(actual: np.ndarray, forecast: np.ndarray, train: np.ndarray, season_length: int) -> float | None:
    scale = seasonal_naive_scale(train, season_length)
    if scale == 0:
        return None
    return mae(np.asarray(actual, float), np.asarray(forecast, float)) / scale


def coverage(actual: np.ndarray, lower: np.ndarray, upper: np.ndarray) -> float:
    return float(np.mean((actual >= lower) & (actual <= upper)))


def rolling_origin_splits(n: int, horizon: int, n_folds: int = 3) -> list[tuple[int, int]]:
    """Return (train_end, test_end) index pairs; train = [0, train_end), test = [train_end, test_end)."""
    if horizon < 1:
        raise ValueError("horizon must be at least 1.")
    if n_folds < 3:
        raise ValueError("At least 3 folds are required.")
    first_train = n - n_folds * horizon
    if first_train < 1:
        raise InsufficientDataError(
            f"{n_folds} folds of horizon {horizon} need more than {n_folds * horizon} points, got {n}."
        )
    return [(n - (n_folds - i) * horizon, n - (n_folds - i - 1) * horizon) for i in range(n_folds)]


@dataclass
class FoldResult:
    train_size: int
    test_start: str
    test_end: str
    mae: float
    rmse: float
    smape: float
    mase: float | None
    coverage_80: float
    seconds: float


@dataclass
class ModelBacktest:
    model: str
    status: str  # "ok" | "unavailable" | "failed"
    error: str | None = None
    metrics: dict[str, float | None] = field(default_factory=dict)
    folds: list[FoldResult] = field(default_factory=list)


@dataclass
class BacktestResult:
    freq: Frequency
    horizon: int
    n_folds: int
    season_length: int
    models: list[ModelBacktest]
    best_model: str | None
    best_model_reason: str

    def to_dict(self) -> dict[str, Any]:
        return _json_safe(asdict(self))


def _mean(values: Iterable[float | None]) -> float | None:
    vals = list(values)
    if not vals or any(v is None or not math.isfinite(v) for v in vals):
        return None
    return float(np.mean(vals))


def backtest_model(
    model: ForecastModel, series: pd.Series, freq: Frequency, horizon: int, n_folds: int = 3
) -> ModelBacktest:
    """Backtest one model. Errors are captured in the result, never replaced by other numbers."""
    status = model.availability(freq)
    if not status.available:
        return ModelBacktest(model.name, "unavailable", status.reason)

    m = SEASON_LENGTH[freq]
    splits = rolling_origin_splits(len(series), horizon, n_folds)
    folds: list[FoldResult] = []
    for i, (train_end, test_end) in enumerate(splits):
        train, test = series.iloc[:train_end], series.iloc[train_end:test_end]
        started = time.perf_counter()
        try:
            fc = model.fit_predict(train, horizon, freq)
        except ModelUnavailableError as exc:
            return ModelBacktest(model.name, "unavailable", str(exc))
        except ForecastError as exc:
            return ModelBacktest(model.name, "failed", f"fold {i + 1}: {exc}")
        seconds = time.perf_counter() - started
        y, ytr = test.to_numpy(float), train.to_numpy(float)
        folds.append(
            FoldResult(
                train_size=len(train),
                test_start=str(test.index[0]),
                test_end=str(test.index[-1]),
                mae=mae(y, fc.forecast),
                rmse=rmse(y, fc.forecast),
                smape=smape(y, fc.forecast),
                mase=mase(y, fc.forecast, ytr, m),
                coverage_80=coverage(y, fc.lower_80, fc.upper_80),
                seconds=round(seconds, 3),
            )
        )
    metrics = {name: _mean(getattr(f, name) for f in folds) for name in METRICS}
    return ModelBacktest(model.name, "ok", None, metrics, folds)


def select_best(results: list[ModelBacktest]) -> tuple[str | None, str]:
    scored = [r for r in results if r.status == "ok" and r.metrics.get("mase") is not None]
    if not scored:
        return None, "No model produced a defined MASE on every fold."
    best = min(scored, key=lambda r: r.metrics["mase"])
    return best.model, f"Lowest mean MASE ({best.metrics['mase']:.3f}) over {len(best.folds)} folds."


def backtest(
    series: pd.Series,
    freq: Frequency,
    horizon: int,
    models: list[ForecastModel],
    n_folds: int = 3,
) -> BacktestResult:
    """Backtest every model on the same folds and pick the best by mean MASE."""
    rolling_origin_splits(len(series), horizon, n_folds)  # fail fast on short series
    results = [backtest_model(m, series, freq, horizon, n_folds) for m in models]
    best, reason = select_best(results)
    return BacktestResult(freq, horizon, n_folds, SEASON_LENGTH[freq], results, best, reason)


def _json_safe(obj: Any) -> Any:
    """Convert numpy scalars and non-finite floats so the result serialises to strict JSON."""
    if isinstance(obj, dict):
        return {k: _json_safe(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_json_safe(v) for v in obj]
    if isinstance(obj, (np.floating, float)):
        f = float(obj)
        return f if math.isfinite(f) else None
    if isinstance(obj, np.integer):
        return int(obj)
    return obj
