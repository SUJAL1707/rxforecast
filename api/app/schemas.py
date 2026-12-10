"""Pydantic request and response schemas for every endpoint."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .forecasting.frequency import Frequency
from .forecasting.io import PRODUCTS
from .forecasting.models import MODEL_REGISTRY

Category = Literal["M01AB", "M01AE", "N02BA", "N02BE", "N05B", "N05C", "R03", "R06"]
ModelName = Literal["SeasonalNaive", "ETS", "SARIMA", "Prophet", "LSTM"]
DATASET_ID_PATTERN = r"^[A-Za-z0-9_-]{1,64}$"

assert set(Category.__args__) == set(PRODUCTS)  # type: ignore[attr-defined]
assert set(ModelName.__args__) == set(MODEL_REGISTRY)  # type: ignore[attr-defined]


class ErrorResponse(BaseModel):
    detail: str


class HealthResponse(BaseModel):
    status: Literal["ok"]


# ---------------------------------------------------------------------------------------------
# Datasets and upload
# ---------------------------------------------------------------------------------------------


class ColumnSummary(BaseModel):
    category: Category
    total: float
    mean: float
    min: float
    max: float
    zero_periods: int = Field(description="Number of periods with 0 units.")


class DatasetInfo(BaseModel):
    dataset_id: str
    source: Literal["sample", "upload"]
    name: str
    frequency: Frequency
    start: datetime
    end: datetime
    rows: int
    categories: list[Category]
    expires_at: Optional[datetime] = Field(None, description="Upload expiry (UTC). None for samples.")
    precomputed_horizon: Optional[int] = Field(
        None, description="Horizon of the precomputed forecasts (samples only)."
    )


class DatasetList(BaseModel):
    datasets: list[DatasetInfo]


class UploadResponse(DatasetInfo):
    columns: list[ColumnSummary]


# ---------------------------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------------------------


class CategoryShare(BaseModel):
    category: Category
    units: float
    share: float = Field(description="Fraction of total units, 0-1.")


class Growth(BaseModel):
    label: str
    current_start: datetime
    current_end: datetime
    current_units: float
    previous_start: datetime
    previous_end: datetime
    previous_units: float
    growth_pct: Optional[float] = Field(None, description="None when previous_units is 0.")


class AveragePerPeriod(BaseModel):
    value: float
    label: str


class Kpis(BaseModel):
    total_units: float
    growth: Optional[Growth] = Field(None, description="None when there are fewer than 2 seasons of data.")
    growth_unavailable_reason: Optional[str] = None
    top_category: CategoryShare
    share_by_category: list[CategoryShare]
    average_per_period: AveragePerPeriod


class ProfileBucket(BaseModel):
    key: int
    label: str
    periods: int = Field(description="Number of periods averaged in this bucket.")
    total: float
    by_category: dict[Category, float]


class SeasonalityProfile(BaseModel):
    kind: Literal["hour", "weekday", "month"]
    unit_label: str
    buckets: list[ProfileBucket]


class SummaryResponse(BaseModel):
    dataset_id: str
    frequency: Frequency
    start: datetime
    end: datetime
    rows: int
    kpis: Kpis
    seasonality: list[SeasonalityProfile]


# ---------------------------------------------------------------------------------------------
# Series
# ---------------------------------------------------------------------------------------------


class SeriesResponse(BaseModel):
    dataset_id: str
    frequency: Frequency = Field(description="Frequency of the returned points (after aggregation).")
    source_frequency: Frequency
    start: Optional[datetime]
    end: Optional[datetime]
    dates: list[datetime]
    series: dict[str, list[float]] = Field(description="Category code (or 'total') -> values.")
    partial_periods: list[datetime] = Field(
        description="Aggregated periods that are only partly covered by the data."
    )


# ---------------------------------------------------------------------------------------------
# Forecast
# ---------------------------------------------------------------------------------------------


class ForecastRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dataset_id: str = Field(pattern=DATASET_ID_PATTERN)
    category: Category
    horizon: Optional[int] = Field(
        None, ge=1, description="Periods ahead. Defaults to the dataset's standard horizon."
    )
    models: Optional[list[ModelName]] = Field(
        None, min_length=1, description="Defaults to every model that supports the dataset's frequency."
    )

    @field_validator("models")
    @classmethod
    def _unique(cls, v: Optional[list[str]]) -> Optional[list[str]]:
        if v is not None and len(set(v)) != len(v):
            raise ValueError("models must not contain duplicates")
        return v


class ForecastSeries(BaseModel):
    dates: list[datetime]
    forecast: list[float]
    lower_80: list[float]
    upper_80: list[float]


class FoldMetrics(BaseModel):
    train_size: int
    test_start: datetime
    test_end: datetime
    mae: float
    rmse: float
    smape: float
    mase: Optional[float]
    coverage_80: float
    seconds: float


class BacktestMetrics(BaseModel):
    mae: Optional[float]
    rmse: Optional[float]
    smape: Optional[float]
    mase: Optional[float]
    coverage_80: Optional[float]


class ModelResult(BaseModel):
    model: ModelName
    status: Literal["ok", "unavailable", "failed"]
    error: Optional[str] = None
    forecast: Optional[ForecastSeries] = None
    params: dict[str, Any] = Field(default_factory=dict)
    backtest_status: Literal["ok", "unavailable", "failed"]
    backtest_error: Optional[str] = None
    metrics: Optional[BacktestMetrics] = None
    folds: list[FoldMetrics] = Field(default_factory=list)


class BacktestMethod(BaseModel):
    n_folds: int
    horizon: int
    season_length: int
    description: str


class ForecastResponse(BaseModel):
    dataset_id: str
    category: Category
    frequency: Frequency
    horizon: int
    source: Literal["precomputed", "computed"]
    generated_at: datetime
    last_observation: datetime
    history_used: int = Field(description="Number of observations the models were fit on.")
    backtest: BacktestMethod
    models: list[ModelResult]
    best_model: Optional[ModelName]
    best_model_reason: str


# ---------------------------------------------------------------------------------------------
# Benchmark
# ---------------------------------------------------------------------------------------------


class BenchmarkResponse(BaseModel):
    model_config = ConfigDict(extra="allow")

    generated_at: str
    method: dict[str, str]
    environment: dict[str, str]
    datasets: dict[str, dict[str, Any]]
    summary: dict[str, dict[str, dict[str, Any]]]
    max_fit_seconds: dict[str, float]
    total_seconds: float
    results: dict[str, dict[str, dict[str, Any]]]


class LstmMetricRow(BaseModel):
    product: str
    model: str
    mae: float
    rmse: float
    smape: float


class LstmRecursiveMetrics(BaseModel):
    origins: int
    horizon: int
    rows: list[LstmMetricRow]


class LstmBenchmarkResponse(BaseModel):
    """Test-set metrics for the hourly LSTM against the same-hour-last-week baseline (Phase 3)."""

    model_config = ConfigDict(extra="allow")

    generated_at: str
    data: str
    splits: dict[str, dict[str, Any]]
    model: dict[str, Any]
    baseline: str
    negative_forecasts: str
    test_one_step: list[LstmMetricRow]
    test_24h_recursive: LstmRecursiveMetrics
