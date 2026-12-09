import math

import numpy as np
import pandas as pd
import pytest

from app.forecasting.evaluate import (
    backtest,
    backtest_model,
    mae,
    mase,
    rmse,
    rolling_origin_splits,
    seasonal_naive_scale,
    select_best,
    smape,
)
from app.forecasting.models import (
    Forecast,
    ForecastModel,
    LSTMOnnx,
    ModelFitError,
    SeasonalNaive,
)


def test_mae_rmse():
    a, f = np.array([1.0, 2.0, 3.0]), np.array([2.0, 2.0, 5.0])
    assert mae(a, f) == pytest.approx(1.0)
    assert rmse(a, f) == pytest.approx(math.sqrt(5 / 3))


def test_smape_handles_zeros():
    # 0/0 counts as 0; a zero actual with a non-zero forecast is the maximum 200.
    assert smape(np.array([0.0, 0.0]), np.array([0.0, 0.0])) == 0.0
    assert smape(np.array([0.0]), np.array([5.0])) == pytest.approx(200.0)
    assert smape(np.array([100.0, 0.0]), np.array([50.0, 0.0])) == pytest.approx((200 * 50 / 150) / 2)


def test_mase_scales_by_in_sample_seasonal_naive():
    train = np.array([1.0, 2.0, 3.0, 5.0, 4.0, 6.0])  # m=2 diffs: 2, 3, 1, 1 -> scale 1.75
    assert seasonal_naive_scale(train, 2) == pytest.approx(1.75)
    assert mase(np.array([4.0, 6.0]), np.array([5.0, 6.0]), train, 2) == pytest.approx(0.5 / 1.75)


def test_mase_undefined_for_constant_training_data():
    assert mase(np.array([1.0]), np.array([1.0]), np.zeros(10), 2) is None


def test_rolling_origin_splits():
    assert rolling_origin_splits(20, 4, 3) == [(8, 12), (12, 16), (16, 20)]


def test_rolling_origin_requires_three_folds_and_enough_data():
    with pytest.raises(ValueError, match="At least 3 folds"):
        rolling_origin_splits(100, 5, 2)
    with pytest.raises(Exception, match="need more than 12 points"):
        rolling_origin_splits(12, 4, 3)


def weekly_pattern(n_weeks: int = 20, noise: float = 0.0) -> pd.Series:
    rng = np.random.default_rng(0)
    pattern = np.array([5.0, 7.0, 6.0, 8.0, 9.0, 3.0, 1.0])
    y = np.tile(pattern, n_weeks) + noise * rng.standard_normal(7 * n_weeks)
    return pd.Series(y, index=pd.date_range("2020-01-01", periods=len(y), freq="D"), name="M01AB")


def test_seasonal_naive_is_exact_on_pure_seasonal_series():
    res = backtest_model(SeasonalNaive(), weekly_pattern(), "daily", horizon=7)
    assert res.status == "ok"
    assert len(res.folds) == 3
    assert res.metrics["mae"] == 0.0
    assert res.metrics["coverage_80"] == 1.0
    # Folds are consecutive, horizon-sized and end at the last point.
    assert [f.train_size for f in res.folds] == [119, 126, 133]


class ConstantModel(ForecastModel):
    name = "Constant"

    def __init__(self, value: float):
        self.value = value

    def _fit_predict(self, y, series, horizon, freq):
        f = np.full(horizon, self.value)
        return f, f - 1, f + 1, {}


class BrokenModel(ForecastModel):
    name = "Broken"

    def _fit_predict(self, y, series, horizon, freq):
        raise ModelFitError("boom")


def test_backtest_picks_lowest_mase_and_reports_failures():
    series = weekly_pattern(noise=0.5)
    result = backtest(series, "daily", 7, [ConstantModel(5.6), SeasonalNaive(), BrokenModel()])
    by_name = {m.model: m for m in result.models}
    assert result.best_model == "SeasonalNaive"
    assert by_name["Constant"].metrics["mase"] > by_name["SeasonalNaive"].metrics["mase"]
    assert by_name["Broken"].status == "failed"
    assert "boom" in by_name["Broken"].error
    assert by_name["Broken"].metrics == {}
    d = result.to_dict()
    assert d["best_model"] == "SeasonalNaive"


def test_unavailable_model_is_reported_not_scored():
    res = backtest_model(LSTMOnnx(), weekly_pattern(), "daily", horizon=7)
    assert res.status == "unavailable"
    assert "hourly" in res.error


def test_negative_forecasts_are_clipped_to_zero():
    fc = ConstantModel(-3.0).fit_predict(weekly_pattern(), 5, "daily")
    assert isinstance(fc, Forecast)
    assert (fc.forecast == 0).all() and (fc.lower_80 == 0).all() and (fc.upper_80 == 0).all()


def test_select_best_with_no_scores():
    best, reason = select_best([])
    assert best is None and "No model" in reason
