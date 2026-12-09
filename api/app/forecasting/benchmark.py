"""Benchmark every model on every product of the daily, weekly and monthly sample files.

Usage (from /api):  python -m app.forecasting.benchmark [--data-dir ../data] [--jobs N]

Writes:
- app/static/benchmark.json        rolling-origin backtest metrics per dataset, product and model
- app/static/sample_forecasts.json forecasts from every model fit on the full sample series

The LSTM is hourly-only, so it is not part of this benchmark.
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone
from importlib.metadata import version
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from .evaluate import _json_safe, backtest
from .frequency import SEASON_LENGTH, Frequency, detect_frequency
from .io import PRODUCTS, load_sales_csv
from .models import ForecastError, get_model

API_DIR = Path(__file__).resolve().parents[2]
DEFAULT_DATA_DIR = API_DIR.parent / "data"
STATIC_DIR = API_DIR / "app" / "static"

SAMPLE_FILES: dict[Frequency, str] = {
    "daily": "salesdaily.csv",
    "weekly": "salesweekly.csv",
    "monthly": "salesmonthly.csv",
}
# The daily file defines which calendar days were observed; weekly and monthly periods that are
# not fully inside that range are partial aggregates and are dropped.
COVERAGE_FILE = "salesdaily.csv"
HORIZONS: dict[Frequency, int] = {"daily": 28, "weekly": 13, "monthly": 6}
N_FOLDS = 3
MODELS = ("SeasonalNaive", "ETS", "SARIMA", "Prophet")


def complete_periods(
    df: pd.DataFrame, freq: Frequency, first_day: pd.Timestamp, last_day: pd.Timestamp
) -> tuple[pd.DataFrame, list[str]]:
    """Drop weekly/monthly rows whose period is not fully inside [first_day, last_day].

    Weekly rows are labelled by the period's last day (Sunday); monthly rows by the month end.
    """
    if freq == "weekly":
        start, end = df.index - pd.Timedelta(days=6), df.index
    elif freq == "monthly":
        start = df.index.to_period("M").start_time
        end = df.index.to_period("M").end_time.normalize()
    else:
        return df, []
    keep = (start >= first_day) & (end <= last_day)
    dropped = [str(d.date()) for d in df.index[~keep]]
    return df.loc[keep], dropped


def load_dataset(data_dir: Path, freq: Frequency) -> tuple[pd.DataFrame, list[str]]:
    df = load_sales_csv(data_dir / SAMPLE_FILES[freq])
    detected = detect_frequency(df.index)
    if detected != freq:
        raise RuntimeError(f"{SAMPLE_FILES[freq]} was detected as {detected}, expected {freq}.")
    coverage = load_sales_csv(data_dir / COVERAGE_FILE).index
    return complete_periods(df, freq, coverage[0].normalize(), coverage[-1].normalize())


def run_product(data_dir: str, freq: Frequency, product: str) -> dict[str, Any]:
    """Backtest every model on one series, then fit each on the full series for sample forecasts."""
    np.random.seed(0)  # Prophet draws its uncertainty samples from numpy's global RNG
    df, _ = load_dataset(Path(data_dir), freq)
    series = df[product]
    horizon = HORIZONS[freq]
    models = [get_model(name) for name in MODELS]

    result = backtest(series, freq, horizon, models, N_FOLDS).to_dict()

    forecasts: dict[str, Any] = {}
    errors: dict[str, str] = {}
    for model in models:
        started = time.perf_counter()
        try:
            fc = model.fit_predict(series, horizon, freq)
        except ForecastError as exc:
            errors[model.name] = f"{type(exc).__name__}: {exc}"
            continue
        forecasts[model.name] = {
            "dates": [str(d.date()) for d in fc.index],
            "forecast": fc.forecast.tolist(),
            "lower_80": fc.lower_80.tolist(),
            "upper_80": fc.upper_80.tolist(),
            "params": fc.params,
            "fit_seconds": round(time.perf_counter() - started, 3),
        }
    return {"freq": freq, "product": product, "backtest": result, "forecasts": forecasts, "errors": errors}


def summarise(results: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Per dataset and model: mean/median MASE, wins, and products where it beats SeasonalNaive."""
    summary: dict[str, Any] = {}
    for freq, by_product in results.items():
        per_model: dict[str, Any] = {}
        for name in MODELS:
            mases, wins, beats, failed = [], 0, 0, 0
            for res in by_product.values():
                rows = {m["model"]: m for m in res["models"]}
                row = rows[name]
                if row["status"] != "ok" or row["metrics"]["mase"] is None:
                    failed += 1
                    continue
                mases.append(row["metrics"]["mase"])
                wins += res["best_model"] == name
                naive = rows["SeasonalNaive"]["metrics"].get("mase")
                if name != "SeasonalNaive" and naive is not None and row["metrics"]["mase"] < naive:
                    beats += 1
            per_model[name] = {
                "products_evaluated": len(mases),
                "products_failed": failed,
                "mean_mase": float(np.mean(mases)) if mases else None,
                "median_mase": float(np.median(mases)) if mases else None,
                "best_model_count": wins,
                "beats_seasonal_naive": None if name == "SeasonalNaive" else beats,
            }
        summary[freq] = per_model
    return summary


def print_report(results: dict[str, dict[str, Any]], summary: dict[str, Any]) -> None:
    for freq, by_product in results.items():
        first = next(iter(by_product.values()))
        print(f"\n=== {freq.upper()}  (horizon {first['horizon']}, {first['n_folds']} folds, "
              f"season {first['season_length']})  mean MASE over folds, lower is better ===")
        header = f"{'product':<8}" + "".join(f"{m:>15}" for m in MODELS) + f"{'best':>15}"
        print(header)
        print("-" * len(header))
        for product, res in by_product.items():
            rows = {m["model"]: m for m in res["models"]}
            cells = []
            for name in MODELS:
                row = rows[name]
                if row["status"] != "ok":
                    cells.append(f"{row['status']:>15}")
                elif row["metrics"]["mase"] is None:
                    cells.append(f"{'undefined':>15}")
                else:
                    mark = "*" if res["best_model"] == name else " "
                    cells.append(f"{row['metrics']['mase']:>14.3f}{mark}")
            print(f"{product:<8}" + "".join(cells) + f"{res['best_model'] or '-':>15}")
        print("-" * len(header))
        s = summary[freq]
        print(f"{'mean':<8}" + "".join(
            f"{s[m]['mean_mase']:>15.3f}" if s[m]["mean_mase"] is not None else f"{'-':>15}" for m in MODELS))
        print(f"{'wins':<8}" + "".join(f"{s[m]['best_model_count']:>15}" for m in MODELS))
        print(f"{'>naive':<8}" + "".join(
            f"{'-':>15}" if s[m]["beats_seasonal_naive"] is None
            else f"{str(s[m]['beats_seasonal_naive']) + '/' + str(s[m]['products_evaluated']):>15}"
            for m in MODELS))

        print(f"\n  sMAPE % / 80% interval coverage (mean over products)")
        for name in MODELS:
            sm = [r["metrics"]["smape"] for res in by_product.values() for r in res["models"]
                  if r["model"] == name and r["status"] == "ok"]
            cov = [r["metrics"]["coverage_80"] for res in by_product.values() for r in res["models"]
                   if r["model"] == name and r["status"] == "ok"]
            if sm:
                print(f"  {name:<14} sMAPE {np.mean(sm):6.1f}   coverage {np.mean(cov) * 100:5.1f}%")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR)
    parser.add_argument("--jobs", type=int, default=os.cpu_count() or 1)
    args = parser.parse_args(argv)

    # One BLAS thread per worker process so timings reflect single-CPU behaviour.
    for var in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "VECLIB_MAXIMUM_THREADS"):
        os.environ.setdefault(var, "1")

    data_dir = args.data_dir.resolve()
    datasets: dict[str, Any] = {}
    for freq in SAMPLE_FILES:
        df, dropped = load_dataset(data_dir, freq)
        datasets[freq] = {
            "file": SAMPLE_FILES[freq],
            "season_length": SEASON_LENGTH[freq],
            "horizon": HORIZONS[freq],
            "n_observations": len(df),
            "start": str(df.index[0].date()),
            "end": str(df.index[-1].date()),
            "dropped_partial_periods": dropped,
        }

    tasks = [(str(data_dir), freq, product) for freq in SAMPLE_FILES for product in PRODUCTS]
    started = time.perf_counter()
    print(f"Running {len(tasks)} series x {len(MODELS)} models with {args.jobs} worker(s)...", flush=True)
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        outputs = list(pool.map(run_product, *zip(*tasks)))
    elapsed = time.perf_counter() - started

    results: dict[str, dict[str, Any]] = {f: {} for f in SAMPLE_FILES}
    forecasts: dict[str, Any] = {
        f: {"horizon": HORIZONS[f], "last_observation": datasets[f]["end"], "products": {}} for f in SAMPLE_FILES
    }
    max_seconds: dict[str, float] = {m: 0.0 for m in MODELS}
    for out in outputs:
        bt = out["backtest"]
        results[out["freq"]][out["product"]] = bt
        forecasts[out["freq"]]["products"][out["product"]] = {
            "best_model": bt["best_model"],
            "forecasts": out["forecasts"],
            "errors": out["errors"],
        }
        for row in bt["models"]:
            for fold in row["folds"]:
                max_seconds[row["model"]] = max(max_seconds[row["model"]], fold["seconds"])
        for name, fc in out["forecasts"].items():
            max_seconds[name] = max(max_seconds[name], fc["fit_seconds"])

    summary = summarise(results)
    generated_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    env = {
        "python": platform.python_version(),
        **{pkg: version(pkg) for pkg in ("numpy", "pandas", "statsmodels", "prophet")},
    }
    benchmark = {
        "generated_at": generated_at,
        "method": {
            "backtest": f"rolling origin, expanding window, {N_FOLDS} non-overlapping folds of length horizon",
            "metrics": "mean over folds of MAE, RMSE, sMAPE (%), MASE (scaled by in-sample seasonal "
                       "naive MAE of each fold's training data) and 80% interval coverage",
            "best_model": "lowest mean MASE",
            "partial_periods": "weekly/monthly rows whose period is not fully inside the daily "
                               "file's date range are dropped",
        },
        "environment": env,
        "datasets": datasets,
        "summary": summary,
        "max_fit_seconds": {k: round(v, 2) for k, v in max_seconds.items()},
        "total_seconds": round(elapsed, 1),
        "results": results,
    }
    sample = {
        "generated_at": generated_at,
        "description": "Forecasts from each model fit on the full sample series, after dropping "
                       "partial periods. best_model comes from benchmark.json.",
        "environment": env,
        "datasets": forecasts,
    }

    STATIC_DIR.mkdir(parents=True, exist_ok=True)
    for name, payload in (("benchmark.json", benchmark), ("sample_forecasts.json", sample)):
        path = STATIC_DIR / name
        path.write_text(json.dumps(_json_safe(payload), indent=1, allow_nan=False) + "\n")
        print(f"Wrote {path}")

    for freq, info in datasets.items():
        if info["dropped_partial_periods"]:
            print(f"{freq}: dropped partial periods {', '.join(info['dropped_partial_periods'])}")
    print_report(results, summary)
    print(f"\nMax single fit time (s): " + ", ".join(f"{k} {v:.2f}" for k, v in max_seconds.items()))
    print(f"Total {elapsed:.0f} s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
