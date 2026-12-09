"""Forecasting models behind one interface.

Every model implements ``fit_predict(series, horizon, freq) -> Forecast`` where ``Forecast`` holds
the point forecast and an 80% prediction interval. Models are fit on the series passed in; nothing
is pre-trained except the LSTM, which is loaded from ONNX.

The only change made to model output is clipping negative values to 0 (sales cannot be negative).
A model that cannot produce a forecast raises a ForecastError subclass. It never substitutes
another result.
"""

from __future__ import annotations

import itertools
import json
import logging
import time
import warnings
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, ClassVar

import numpy as np
import pandas as pd
from scipy.stats import norm

from .frequency import FREQUENCIES, SEASON_LENGTH, Frequency, future_index

Z_80 = float(norm.ppf(0.9))  # two-sided 80% interval -> 10th and 90th percentiles

# Fixed location of the Phase 3 LSTM artifacts. Never built from user input.
MODELS_DIR = Path(__file__).resolve().parents[2] / "models"
LSTM_ONNX_PATH = MODELS_DIR / "lstm.onnx"
LSTM_SCALER_PATH = MODELS_DIR / "scaler.json"


class ForecastError(Exception):
    """Base class for errors raised by models."""


class ModelUnavailableError(ForecastError):
    """The model cannot run in this deployment or for this frequency (e.g. missing artifacts)."""


class InsufficientDataError(ForecastError):
    """The series is too short for this model."""


class ModelFitError(ForecastError):
    """The model failed to fit or produced an invalid forecast."""


@dataclass(frozen=True)
class Forecast:
    index: pd.DatetimeIndex
    forecast: np.ndarray
    lower_80: np.ndarray
    upper_80: np.ndarray
    params: dict[str, Any] = field(default_factory=dict)  # chosen specification, for reporting


@dataclass(frozen=True)
class Availability:
    available: bool
    reason: str | None = None


class ForecastModel:
    name: ClassVar[str]
    supported_freqs: ClassVar[tuple[Frequency, ...]] = FREQUENCIES

    def availability(self, freq: Frequency) -> Availability:
        if freq not in self.supported_freqs:
            return Availability(
                False, f"{self.name} supports {', '.join(self.supported_freqs)} data only, not {freq}."
            )
        return Availability(True)

    def fit_predict(self, series: pd.Series, horizon: int, freq: Frequency) -> Forecast:
        _check_inputs(series, horizon, freq)
        status = self.availability(freq)
        if not status.available:
            raise ModelUnavailableError(status.reason)

        y = series.to_numpy(dtype="float64")
        point, lower, upper, params = self._fit_predict(y, series, horizon, freq)

        point, lower, upper = (np.asarray(a, dtype="float64").reshape(-1) for a in (point, lower, upper))
        for label, arr in (("forecast", point), ("lower_80", lower), ("upper_80", upper)):
            if arr.shape != (horizon,):
                raise ModelFitError(f"{self.name} returned {arr.shape[0]} {label} values, expected {horizon}.")
            if not np.all(np.isfinite(arr)):
                raise ModelFitError(f"{self.name} produced non-finite {label} values.")

        return Forecast(
            index=future_index(series.index, freq, horizon),
            forecast=np.clip(point, 0.0, None),
            lower_80=np.clip(lower, 0.0, None),
            upper_80=np.clip(upper, 0.0, None),
            params=params,
        )

    def _fit_predict(
        self, y: np.ndarray, series: pd.Series, horizon: int, freq: Frequency
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray, dict[str, Any]]:
        raise NotImplementedError


def _check_inputs(series: pd.Series, horizon: int, freq: Frequency) -> None:
    if not isinstance(series, pd.Series) or not isinstance(series.index, pd.DatetimeIndex):
        raise ValueError("series must be a pandas Series with a DatetimeIndex.")
    if freq not in FREQUENCIES:
        raise ValueError(f"freq must be one of {FREQUENCIES}, got {freq!r}.")
    if not isinstance(horizon, (int, np.integer)) or isinstance(horizon, bool) or horizon < 1:
        raise ValueError(f"horizon must be a positive integer, got {horizon!r}.")
    if series.isna().any():
        raise ValueError("series contains missing values.")
    if not series.index.is_monotonic_increasing:
        raise ValueError("series index must be sorted.")


# --------------------------------------------------------------------------------------------
# Seasonal naive
# --------------------------------------------------------------------------------------------


class SeasonalNaive(ForecastModel):
    """Repeat the last observed season. Intervals follow Hyndman & Athanasopoulos (FPP3, 5.5):
    sigma_h = sigma * sqrt(k + 1), with k the number of complete seasons in the forecast horizon
    before step h and sigma the RMSE of the in-sample seasonal naive residuals."""

    name = "SeasonalNaive"

    def _fit_predict(self, y, series, horizon, freq):
        m = SEASON_LENGTH[freq]
        if len(y) <= m:
            raise InsufficientDataError(f"SeasonalNaive needs more than {m} observations, got {len(y)}.")
        h = np.arange(1, horizon + 1)
        k = (h - 1) // m
        point = y[len(y) - m + (h - 1) % m]
        resid = y[m:] - y[:-m]
        sigma = float(np.sqrt(np.mean(resid**2)))
        half = Z_80 * sigma * np.sqrt(k + 1)
        return point, point - half, point + half, {"season_length": m}


# --------------------------------------------------------------------------------------------
# ETS (Holt-Winters exponential smoothing)
# --------------------------------------------------------------------------------------------


class ETS(ForecastModel):
    """statsmodels ExponentialSmoothing with additive components.

    Multiplicative forms are excluded because the data contains zeros. Candidates are
    {no trend, damped additive trend} x {no season, additive season}; the one with the lowest
    AICc is used. The seasonal form needs at least two full seasons. The 80% interval is the
    10th-90th percentile of 1000 simulated future paths with bootstrapped residuals.
    """

    name = "ETS"
    n_simulations = 1000

    def _fit_predict(self, y, series, horizon, freq):
        from statsmodels.tsa.holtwinters import ExponentialSmoothing

        m = SEASON_LENGTH[freq]
        if len(y) < 10:
            raise InsufficientDataError(f"ETS needs at least 10 observations, got {len(y)}.")
        seasonal_options = [None, "add"] if len(y) >= 2 * m + 2 else [None]

        best, best_spec, errors = None, None, []
        for trend, seasonal in itertools.product([None, "add"], seasonal_options):
            spec = {"trend": trend, "damped_trend": trend is not None, "seasonal": seasonal}
            try:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore")
                    model = ExponentialSmoothing(
                        y,
                        trend=trend,
                        damped_trend=trend is not None,
                        seasonal=seasonal,
                        seasonal_periods=m if seasonal else None,
                        initialization_method="estimated" if m <= 24 else "heuristic",
                    )
                    fit = model.fit(optimized=True)
            except Exception as exc:  # noqa: BLE001 - recorded and reported below
                errors.append(f"{spec}: {exc}")
                continue
            if not np.isfinite(fit.aicc):
                errors.append(f"{spec}: non-finite AICc")
                continue
            if best is None or fit.aicc < best.aicc:
                best, best_spec = fit, spec
        if best is None:
            raise ModelFitError("ETS failed for every candidate: " + "; ".join(errors))

        point = best.forecast(horizon)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            sims = best.simulate(
                horizon, repetitions=self.n_simulations, error="add", anchor="end",
                random_errors="bootstrap", random_state=0,
            )
        sims = np.asarray(sims).reshape(horizon, -1)
        lower, upper = np.percentile(sims, [10, 90], axis=1)
        return point, lower, upper, {**best_spec, "aicc": round(float(best.aicc), 2)}


# --------------------------------------------------------------------------------------------
# SARIMA
# --------------------------------------------------------------------------------------------


class SARIMA(ForecastModel):
    """statsmodels SARIMAX with a small AIC grid search.

    - Differencing is chosen by tests, not by AIC (AIC is not comparable across d):
      D = 1 if STL seasonal strength >= 0.64 (Wang, Smith & Hyndman 2006), d = 1 if KPSS rejects
      level stationarity at 5% on the (seasonally differenced) series.
    - Season length <= 12 (daily, monthly): seasonal ARIMA, grid over a few (p,q)(P,Q) orders.
    - Season length > 12 (hourly 24, weekly 52): a seasonal state of that size is too slow for the
      time budget, so seasonality is modelled with K Fourier pairs as regressors (dynamic harmonic
      regression), grid over K and (p,q).
    - Fit on at most the last MAX_HISTORY observations so the search finishes in under 10 s on
      one CPU.
    """

    name = "SARIMA"
    MAX_HISTORY = 1000
    SEASONAL_GRID = [((1, 1), (0, 1)), ((1, 1), (1, 0)), ((0, 1), (0, 1)), ((1, 0), (1, 0)), ((2, 1), (0, 1))]
    FOURIER_GRID = [(k, pq) for k in (2, 4) for pq in ((1, 1), (2, 1), (1, 0))]
    NONSEASONAL_GRID = [(1, 1), (0, 1), (1, 0), (2, 1), (2, 2)]

    def _fit_predict(self, y, series, horizon, freq):
        from statsmodels.tsa.statespace.sarimax import SARIMAX

        started = time.perf_counter()
        m = SEASON_LENGTH[freq]
        y = y[-self.MAX_HISTORY :]
        n = len(y)
        if n < 20:
            raise InsufficientDataError(f"SARIMA needs at least 20 observations, got {n}.")

        candidates: list[dict[str, Any]] = []
        exog_train = exog_future = None
        if n >= 3 * m and m <= 12:
            D = 1 if _seasonal_strength(y, m) >= 0.64 else 0
            d = _kpss_d(y[m:] - y[:-m] if D else y)
            for (p, q), (P, Q) in self.SEASONAL_GRID:
                candidates.append({"order": (p, d, q), "seasonal_order": (P, D, Q, m), "fourier_k": 0})
        elif n >= 3 * m:
            d = _kpss_d(y)
            for k, (p, q) in self.FOURIER_GRID:
                candidates.append({"order": (p, d, q), "seasonal_order": (0, 0, 0, 0), "fourier_k": k})
        else:
            d = _kpss_d(y)
            for p, q in self.NONSEASONAL_GRID:
                candidates.append({"order": (p, d, q), "seasonal_order": (0, 0, 0, 0), "fourier_k": 0})

        best, best_spec, best_exog_future, errors = None, None, None, []
        for spec in candidates:
            k = spec["fourier_k"]
            if k:
                exog_train, exog_future = _fourier(n, horizon, m, k)
            else:
                exog_train = exog_future = None
            d_total = spec["order"][1] + spec["seasonal_order"][1]
            try:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore")
                    fit = SARIMAX(
                        y, exog=exog_train, order=spec["order"], seasonal_order=spec["seasonal_order"],
                        trend="c" if d_total == 0 else "n",
                    ).fit(disp=False, maxiter=50)
            except Exception as exc:  # noqa: BLE001 - recorded and reported below
                errors.append(f"{spec}: {exc}")
                continue
            if not np.isfinite(fit.aic):
                errors.append(f"{spec}: non-finite AIC")
                continue
            if best is None or fit.aic < best.aic:
                best, best_spec, best_exog_future = fit, spec, exog_future
        if best is None:
            raise ModelFitError("SARIMA failed for every candidate: " + "; ".join(errors))

        pred = best.get_forecast(horizon, exog=best_exog_future)
        ci = np.asarray(pred.conf_int(alpha=0.2))
        params = {
            "order": list(best_spec["order"]),
            "seasonal_order": list(best_spec["seasonal_order"]),
            "fourier_k": best_spec["fourier_k"],
            "aic": round(float(best.aic), 2),
            "train_size": n,
            "search_seconds": round(time.perf_counter() - started, 2),
        }
        return np.asarray(pred.predicted_mean), ci[:, 0], ci[:, 1], params


def _seasonal_strength(y: np.ndarray, m: int) -> float:
    from statsmodels.tsa.seasonal import STL

    res = STL(y, period=m, robust=True).fit()
    var_r = np.var(res.resid)
    var_sr = np.var(res.seasonal + res.resid)
    return 0.0 if var_sr == 0 else max(0.0, 1.0 - var_r / var_sr)


def _kpss_d(y: np.ndarray) -> int:
    from statsmodels.tsa.stattools import kpss

    if np.ptp(y) == 0:
        return 0
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")  # KPSS warns when p is outside its lookup table
        p_value = kpss(y, regression="c", nlags="auto")[1]
    return 1 if p_value < 0.05 else 0


def _fourier(n: int, horizon: int, m: int, k: int) -> tuple[np.ndarray, np.ndarray]:
    t = np.arange(n + horizon)
    cols = []
    for j in range(1, k + 1):
        cols += [np.sin(2 * np.pi * j * t / m), np.cos(2 * np.pi * j * t / m)]
    x = np.column_stack(cols)
    return x[:n], x[n:]


# --------------------------------------------------------------------------------------------
# Prophet
# --------------------------------------------------------------------------------------------


class ProphetModel(ForecastModel):
    """Prophet fit on the given series. Seasonalities are enabled only where the data can show
    them: daily (hourly data), weekly (hourly and daily data), yearly (at least 2 years of data)."""

    name = "Prophet"

    def _fit_predict(self, y, series, horizon, freq):
        _quiet_prophet_logs()
        from prophet import Prophet

        _quiet_prophet_logs()  # cmdstanpy configures its logger on import

        if len(y) < 10:
            raise InsufficientDataError(f"Prophet needs at least 10 observations, got {len(y)}.")
        span_days = (series.index[-1] - series.index[0]).days
        settings = {
            "yearly_seasonality": span_days >= 730,
            "weekly_seasonality": freq in ("hourly", "daily"),
            "daily_seasonality": freq == "hourly",
        }
        df = pd.DataFrame({"ds": series.index, "y": y})
        future = pd.DataFrame({"ds": future_index(series.index, freq, horizon)})
        try:
            model = Prophet(interval_width=0.8, **settings)
            model.fit(df)
            out = model.predict(future)
        except Exception as exc:  # noqa: BLE001 - re-raised as a model error with context
            raise ModelFitError(f"Prophet failed: {exc}") from exc
        return out["yhat"].to_numpy(), out["yhat_lower"].to_numpy(), out["yhat_upper"].to_numpy(), settings


def _quiet_prophet_logs() -> None:
    for noisy in ("prophet", "prophet.plot", "cmdstanpy"):
        logger = logging.getLogger(noisy)
        logger.setLevel(logging.ERROR)
        if not logger.handlers:
            # cmdstanpy attaches an INFO stream handler on first use unless one exists.
            logger.addHandler(logging.NullHandler())
        for handler in logger.handlers:
            handler.setLevel(logging.ERROR)


# --------------------------------------------------------------------------------------------
# LSTM (ONNX)
# --------------------------------------------------------------------------------------------


class LSTMOnnx(ForecastModel):
    """Univariate LSTM served with ONNX Runtime, hourly data only.

    Artifact contract (produced in Phase 3):

    - ``models/lstm.onnx``: one float32 input of shape (batch, seq_len, 1) holding min-max scaled
      values, one output of shape (batch, 1): the next scaled value.
    - ``models/scaler.json``: ``{"seq_len": int, "products": {"<ATC code>": {"min": float,
      "max": float}, ...}}`` with min/max taken from the training split.

    Multi-step forecasts are recursive. The series name must be one of the products in
    scaler.json. The 80% interval uses the RMSE of one-step-ahead errors over the last
    ``seq_len`` points of the series, widened by sqrt(h) for step h.
    """

    name = "LSTM"
    supported_freqs = ("hourly",)
    _session_cache: ClassVar[dict[str, Any]] = {}

    def availability(self, freq):
        base = super().availability(freq)
        if not base.available:
            return base
        missing = [p.name for p in (LSTM_ONNX_PATH, LSTM_SCALER_PATH) if not p.is_file()]
        if missing:
            return Availability(False, f"LSTM not available: missing {', '.join(missing)} in {MODELS_DIR}.")
        return Availability(True)

    def _load(self) -> tuple[Any, str, dict[str, Any]]:
        import onnxruntime as ort

        try:
            scaler = json.loads(LSTM_SCALER_PATH.read_text())
            seq_len = int(scaler["seq_len"])
            products = scaler["products"]
            if seq_len < 1 or not isinstance(products, dict):
                raise ValueError("bad seq_len or products")
        except (OSError, ValueError, KeyError, TypeError) as exc:
            raise ModelUnavailableError(f"LSTM not available: invalid scaler.json ({exc}).") from exc
        key = str(LSTM_ONNX_PATH.stat().st_mtime_ns)
        session = self._session_cache.get(key)
        if session is None:
            try:
                session = ort.InferenceSession(str(LSTM_ONNX_PATH), providers=["CPUExecutionProvider"])
            except Exception as exc:  # noqa: BLE001 - re-raised as unavailable with context
                raise ModelUnavailableError(f"LSTM not available: cannot load lstm.onnx ({exc}).") from exc
            self._session_cache.clear()
            self._session_cache[key] = session
        return session, session.get_inputs()[0].name, scaler

    def _fit_predict(self, y, series, horizon, freq):
        session, input_name, scaler = self._load()
        seq_len = int(scaler["seq_len"])
        product = str(series.name)
        if product not in scaler["products"]:
            raise ModelUnavailableError(f"LSTM was not trained for product {product!r}.")
        lo, hi = float(scaler["products"][product]["min"]), float(scaler["products"][product]["max"])
        if hi <= lo:
            raise ModelUnavailableError(f"LSTM scaler for {product!r} has max <= min.")
        if len(y) < 2 * seq_len:
            raise InsufficientDataError(f"LSTM needs at least {2 * seq_len} observations, got {len(y)}.")

        scaled = ((y - lo) / (hi - lo)).astype("float32")

        def run(windows: np.ndarray) -> np.ndarray:
            out = session.run(None, {input_name: windows[..., None].astype("float32")})[0]
            return np.asarray(out, dtype="float32").reshape(len(windows))

        # One-step-ahead errors over the last seq_len points, in one batch.
        n = len(scaled)
        starts = np.arange(n - 2 * seq_len, n - seq_len)
        windows = np.stack([scaled[s : s + seq_len] for s in starts])
        one_step = run(windows) * (hi - lo) + lo
        sigma = float(np.sqrt(np.mean((y[starts + seq_len] - one_step) ** 2)))

        window = scaled[-seq_len:].copy()
        preds = np.empty(horizon, dtype="float64")
        for i in range(horizon):
            nxt = run(window[None, :])[0]
            preds[i] = nxt
            window = np.append(window[1:], nxt)
        point = preds * (hi - lo) + lo
        half = Z_80 * sigma * np.sqrt(np.arange(1, horizon + 1))
        return point, point - half, point + half, {"seq_len": seq_len}


MODEL_REGISTRY: dict[str, type[ForecastModel]] = {
    cls.name: cls for cls in (SeasonalNaive, ETS, SARIMA, ProphetModel, LSTMOnnx)
}


def get_model(name: str) -> ForecastModel:
    """Instantiate a model by its registry name. Raises KeyError for unknown names."""
    return MODEL_REGISTRY[name]()
