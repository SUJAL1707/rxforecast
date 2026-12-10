"""Forecast orchestration: precomputed results for samples, live backtest + fit for everything else.

Live forecasts run one model at a time behind a semaphore (MAX_CONCURRENT_FORECASTS) so memory
stays bounded on a 512 MB instance. Results are cached in an LRU keyed by the request.
"""

from __future__ import annotations

import threading
import time
from datetime import datetime, timezone
from typing import Any, Optional

import numpy as np
import pandas as pd

from .forecasting.evaluate import ModelBacktest, backtest, select_best
from .forecasting.frequency import SEASON_LENGTH, Frequency
from .forecasting.models import (
    MODEL_REGISTRY,
    ForecastError,
    InsufficientDataError,
    get_model,
)
from .store import Dataset, LRUCache

N_FOLDS = 3
DEFAULT_HORIZON: dict[Frequency, int] = {"hourly": 48, "daily": 28, "weekly": 13, "monthly": 6}
MAX_HORIZON: dict[Frequency, int] = {"hourly": 336, "daily": 180, "weekly": 104, "monthly": 36}
BACKTEST_DESCRIPTION = (
    "Rolling origin, expanding window, {n} non-overlapping folds of length horizon ending at the "
    "last observation. Metrics are means over folds; MASE is scaled by the in-sample seasonal naive "
    "MAE of each fold's training data. best_model = lowest mean MASE among models whose backtest "
    "and final forecast both succeeded."
)


class ApiError(Exception):
    """An error that maps directly to an HTTP response with a readable message."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _backtest_method(horizon: int, freq: Frequency) -> dict[str, Any]:
    return {
        "n_folds": N_FOLDS,
        "horizon": horizon,
        "season_length": SEASON_LENGTH[freq],
        "description": BACKTEST_DESCRIPTION.format(n=N_FOLDS),
    }


def _pick_best(rows: list[dict[str, Any]]) -> tuple[Optional[str], str]:
    """Best model among rows whose backtest and final forecast both succeeded."""
    candidates = [
        ModelBacktest(r["model"], r["backtest_status"], r["backtest_error"], r["metrics"] or {}, r["folds"])
        for r in rows
        if r["status"] == "ok"
    ]
    return select_best(candidates)


class ForecastService:
    def __init__(
        self,
        sample_forecasts: dict[str, Any],
        benchmark: dict[str, Any],
        cache_size: int,
        max_history: int,
        max_concurrent: int,
    ) -> None:
        self.sample_forecasts = sample_forecasts
        self.benchmark = benchmark
        self.cache: LRUCache[tuple, dict[str, Any]] = LRUCache(cache_size)
        self.max_history = max_history
        self._semaphore = threading.BoundedSemaphore(max_concurrent)

    # -- request validation ------------------------------------------------------------------

    def _resolve_models(self, freq: Frequency, requested: Optional[list[str]]) -> list[str]:
        if requested is None:
            return [name for name, cls in MODEL_REGISTRY.items() if freq in cls.supported_freqs]
        for name in requested:
            cls = MODEL_REGISTRY[name]
            if freq not in cls.supported_freqs:
                raise ApiError(
                    400, f"{name} supports {', '.join(cls.supported_freqs)} data only; this dataset is {freq}."
                )
            status = get_model(name).availability(freq)
            if not status.available:
                raise ApiError(503, status.reason or f"{name} is not available.")
        return list(requested)

    def _resolve_horizon(self, dataset: Dataset, horizon: Optional[int]) -> int:
        freq = dataset.frequency
        if horizon is None:
            return dataset.precomputed_horizon or DEFAULT_HORIZON[freq]
        if horizon > MAX_HORIZON[freq]:
            raise ApiError(400, f"horizon for {freq} data must be at most {MAX_HORIZON[freq]}, got {horizon}.")
        return horizon

    # -- entry point -------------------------------------------------------------------------

    def forecast(
        self, dataset: Dataset, category: str, horizon: Optional[int], models: Optional[list[str]]
    ) -> dict[str, Any]:
        freq = dataset.frequency
        names = self._resolve_models(freq, models)
        h = self._resolve_horizon(dataset, horizon)
        key = (dataset.dataset_id, category, h, tuple(names))
        cached = self.cache.get(key)
        if cached is not None:
            return cached
        if dataset.source == "sample" and h == dataset.precomputed_horizon:
            result = self._precomputed(dataset, category, h, names)
        else:
            result = self._live(dataset, category, h, names)
        self.cache.put(key, result)
        return result

    # -- precomputed (built-in samples) ------------------------------------------------------

    def _precomputed(self, dataset: Dataset, category: str, horizon: int, names: list[str]) -> dict[str, Any]:
        freq = dataset.frequency
        try:
            block = self.sample_forecasts["datasets"][freq]
            product = block["products"][category]
            bench = self.benchmark["results"][freq][category]
        except KeyError as exc:
            raise ApiError(500, f"Precomputed forecasts are missing {freq}/{category} ({exc}).") from exc
        last = str(dataset.frame.index[-1].date())
        if block["last_observation"] != last or block["horizon"] != horizon or bench["horizon"] != horizon:
            raise ApiError(
                500,
                "Precomputed sample forecasts do not match the sample data "
                f"(file ends {block['last_observation']}, data ends {last}). "
                "Regenerate them with `python -m app.forecasting.benchmark`.",
            )

        bench_rows = {r["model"]: r for r in bench["models"]}
        rows: list[dict[str, Any]] = []
        for name in names:
            bt = bench_rows.get(name)
            fc = product["forecasts"].get(name)
            if bt is None:
                raise ApiError(500, f"benchmark.json has no backtest for {name} on {freq}/{category}.")
            row = {
                "model": name,
                "status": "ok" if fc is not None else "failed",
                "error": None if fc is not None else product["errors"].get(name, "No precomputed forecast."),
                "forecast": None,
                "params": {},
                "backtest_status": bt["status"],
                "backtest_error": bt["error"],
                "metrics": bt["metrics"] if bt["status"] == "ok" else None,
                "folds": bt["folds"],
            }
            if fc is not None:
                row["forecast"] = {k: fc[k] for k in ("dates", "forecast", "lower_80", "upper_80")}
                row["params"] = fc.get("params", {})
            rows.append(row)

        best, reason = _pick_best(rows)
        return {
            "dataset_id": dataset.dataset_id,
            "category": category,
            "frequency": freq,
            "horizon": horizon,
            "source": "precomputed",
            "generated_at": self.sample_forecasts["generated_at"],
            "last_observation": dataset.frame.index[-1],
            "history_used": len(dataset.frame),
            "backtest": _backtest_method(horizon, freq),
            "models": rows,
            "best_model": best,
            "best_model_reason": reason,
        }

    # -- live --------------------------------------------------------------------------------

    def _live(self, dataset: Dataset, category: str, horizon: int, names: list[str]) -> dict[str, Any]:
        freq = dataset.frequency
        series: pd.Series = dataset.frame[category]
        if self.max_history and len(series) > self.max_history:
            series = series.iloc[-self.max_history :]
        models = [get_model(n) for n in names]

        with self._semaphore:
            np.random.seed(0)  # Prophet samples its intervals from numpy's global RNG
            try:
                bt = backtest(series, freq, horizon, models, N_FOLDS)
            except InsufficientDataError as exc:
                raise ApiError(
                    400, f"Not enough data to backtest a {horizon}-period horizon: {exc} Try a shorter horizon."
                ) from exc
            bt_rows = {r.model: r for r in bt.models}

            rows: list[dict[str, Any]] = []
            for model in models:
                b = bt_rows[model.name]
                row: dict[str, Any] = {
                    "model": model.name,
                    "status": "ok",
                    "error": None,
                    "forecast": None,
                    "params": {},
                    "backtest_status": b.status,
                    "backtest_error": b.error,
                    "metrics": b.metrics if b.status == "ok" else None,
                    "folds": [vars(f) for f in b.folds],
                }
                if b.status == "unavailable":
                    row.update(status="unavailable", error=b.error)
                    rows.append(row)
                    continue
                started = time.perf_counter()
                try:
                    fc = model.fit_predict(series, horizon, freq)
                except ForecastError as exc:
                    row.update(status="failed", error=f"{type(exc).__name__}: {exc}")
                    rows.append(row)
                    continue
                row["forecast"] = {
                    "dates": list(fc.index),
                    "forecast": fc.forecast.tolist(),
                    "lower_80": fc.lower_80.tolist(),
                    "upper_80": fc.upper_80.tolist(),
                }
                row["params"] = {**fc.params, "fit_seconds": round(time.perf_counter() - started, 3)}
                rows.append(row)

        if not any(r["status"] == "ok" for r in rows):
            detail = "; ".join(f"{r['model']}: {r['error']}" for r in rows)
            raise ApiError(422, f"No model could produce a forecast. {detail}")

        best, reason = _pick_best(rows)
        return {
            "dataset_id": dataset.dataset_id,
            "category": category,
            "frequency": freq,
            "horizon": horizon,
            "source": "computed",
            "generated_at": _now(),
            "last_observation": series.index[-1],
            "history_used": len(series),
            "backtest": _backtest_method(horizon, freq),
            "models": rows,
            "best_model": best,
            "best_model_reason": reason,
        }

