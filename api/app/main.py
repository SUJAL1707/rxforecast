"""FastAPI application: datasets, uploads, summaries, series, forecasts and the benchmark.

Run locally (from /api):  uvicorn app.main:app --host "$HOST" --port "$PORT"
"""

from __future__ import annotations

import io
import json
import logging
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path as FsPath
from typing import Any, AsyncGenerator, Optional

from fastapi import FastAPI, Path, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from . import analytics
from .config import MAX_UPLOAD_BYTES, Settings, load_settings
from .forecast_service import ApiError, ForecastService
from .forecasting.models import MODELS_DIR
from .forecasting.frequency import FrequencyError, Frequency, detect_frequency
from .forecasting.io import PRODUCTS, DataValidationError, load_sales_csv
from .schemas import (
    DATASET_ID_PATTERN,
    BenchmarkResponse,
    DatasetInfo,
    DatasetList,
    ErrorResponse,
    ForecastRequest,
    ForecastResponse,
    HealthResponse,
    LstmBenchmarkResponse,
    SeriesResponse,
    SummaryResponse,
    UploadResponse,
)
from .store import Dataset, UploadStore, load_samples

log = logging.getLogger("app")

# Fixed files shipped with the API. Never chosen by request input.
STATIC_DIR = FsPath(__file__).resolve().parent / "static"
BENCHMARK_PATH = STATIC_DIR / "benchmark.json"
SAMPLE_FORECASTS_PATH = STATIC_DIR / "sample_forecasts.json"
LSTM_METRICS_PATH = MODELS_DIR / "lstm_metrics.json"

# Room for multipart boundaries and part headers on top of the file itself.
MULTIPART_OVERHEAD_BYTES = 64 * 1024
UPLOAD_FIELD = "file"


class InMemoryMultiPartParser(MultiPartParser):
    """Starlette's parser spools file parts to a temporary file above 1 MB. The request body is
    capped before it reaches this parser, so a spool limit above that cap keeps uploads in memory."""

    spool_max_size = MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES + 1


ERROR_RESPONSES: dict[int | str, dict[str, Any]] = {
    400: {"model": ErrorResponse},
    404: {"model": ErrorResponse},
}


def create_app(settings: Optional[Settings] = None) -> FastAPI:
    settings = settings or load_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
        app.state.samples = load_samples(settings.data_dir)
        benchmark = json.loads(BENCHMARK_PATH.read_text())
        app.state.benchmark = benchmark
        app.state.lstm_benchmark = json.loads(LSTM_METRICS_PATH.read_text())
        app.state.forecasts = ForecastService(
            sample_forecasts=json.loads(SAMPLE_FORECASTS_PATH.read_text()),
            benchmark=benchmark,
            cache_size=settings.forecast_cache_size,
            max_history=settings.max_forecast_history,
            max_concurrent=settings.max_concurrent_forecasts,
        )
        app.state.uploads = UploadStore(
            settings.upload_ttl_seconds, settings.max_uploads, on_remove=app.state.forecasts.cache.drop_dataset
        )
        yield

    app = FastAPI(
        title="RxForecast API",
        version="1.0.0",
        description="Sales analytics and forecasts for the Kaggle 'Pharma sales data' format.",
        lifespan=lifespan,
    )
    app.state.settings = settings

    if settings.allowed_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=list(settings.allowed_origins),
            allow_methods=["GET", "POST"],
            allow_headers=["Content-Type"],
        )

    @app.exception_handler(ApiError)
    async def _api_error(_request: Request, exc: ApiError) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})

    # -- helpers -----------------------------------------------------------------------------

    def get_dataset(request: Request, dataset_id: str) -> Dataset:
        dataset = request.app.state.samples.get(dataset_id) or request.app.state.uploads.get(dataset_id)
        if dataset is None:
            hours = settings.upload_ttl_seconds / 3600
            raise ApiError(
                404, f"Dataset '{dataset_id}' not found. Uploaded datasets expire {hours:g} hour(s) after upload."
            )
        return dataset

    def info(dataset: Dataset) -> dict[str, Any]:
        return {
            "dataset_id": dataset.dataset_id,
            "source": dataset.source,
            "name": dataset.name,
            "frequency": dataset.frequency,
            "start": dataset.frame.index[0],
            "end": dataset.frame.index[-1],
            "rows": len(dataset.frame),
            "categories": list(PRODUCTS),
            "expires_at": dataset.expires_at,
            "precomputed_horizon": dataset.precomputed_horizon,
        }

    DatasetId = Path(pattern=DATASET_ID_PATTERN, description="Sample id (e.g. sample-daily) or upload id.")

    # -- endpoints ---------------------------------------------------------------------------

    @app.get("/health", response_model=HealthResponse)
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/datasets", response_model=DatasetList)
    def list_datasets(request: Request) -> dict[str, Any]:
        return {"datasets": [info(d) for d in request.app.state.samples.values()]}

    @app.post(
        "/upload",
        response_model=UploadResponse,
        responses={**ERROR_RESPONSES, 413: {"model": ErrorResponse}},
        openapi_extra={
            "requestBody": {
                "required": True,
                "content": {
                    "multipart/form-data": {
                        "schema": {
                            "type": "object",
                            "required": [UPLOAD_FIELD],
                            "properties": {UPLOAD_FIELD: {"type": "string", "format": "binary"}},
                        }
                    }
                },
            }
        },
    )
    async def upload(request: Request) -> dict[str, Any]:
        """Upload a CSV (max 5 MB) as multipart field `file`. Kept in memory only, for 1 hour."""
        content = await _read_upload(request)
        try:
            frame = await run_in_threadpool(load_sales_csv, io.BytesIO(content))
            freq: Frequency = detect_frequency(frame.index)
        except (DataValidationError, FrequencyError) as exc:
            raise ApiError(400, f"Invalid CSV: {exc}") from exc
        filename = getattr(request.state, "upload_filename", None) or "upload.csv"
        dataset = request.app.state.uploads.add(filename[:120], freq, frame)
        return {**info(dataset), "columns": analytics.column_summary(frame)}

    @app.get("/datasets/{dataset_id}/summary", response_model=SummaryResponse, responses=ERROR_RESPONSES)
    def dataset_summary(request: Request, dataset_id: str = DatasetId) -> dict[str, Any]:
        d = get_dataset(request, dataset_id)
        return {
            "dataset_id": d.dataset_id,
            "frequency": d.frequency,
            "start": d.frame.index[0],
            "end": d.frame.index[-1],
            "rows": len(d.frame),
            **analytics.summary(d.frame, d.frequency),
        }

    @app.get("/datasets/{dataset_id}/series", response_model=SeriesResponse, responses=ERROR_RESPONSES)
    def dataset_series(
        request: Request,
        dataset_id: str = DatasetId,
        category: Optional[str] = Query(
            None, description="Category code or 'total'. Omit for every category plus total."
        ),
        start: Optional[date] = Query(None, description="First day to include (inclusive)."),
        end: Optional[date] = Query(None, description="Last day to include (inclusive)."),
        agg: Optional[Frequency] = Query(None, description="Aggregate to this frequency (sum)."),
    ) -> dict[str, Any]:
        if category is not None and category != "total" and category not in PRODUCTS:
            raise ApiError(400, f"Unknown category {category!r}. Use one of {', '.join(PRODUCTS)} or 'total'.")
        d = get_dataset(request, dataset_id)
        try:
            out = analytics.series(d.frame, d.frequency, category, start, end, agg)
        except analytics.AnalyticsError as exc:
            raise ApiError(400, str(exc)) from exc
        return {"dataset_id": d.dataset_id, **out}

    @app.post(
        "/forecast",
        response_model=ForecastResponse,
        responses={**ERROR_RESPONSES, 422: {"model": ErrorResponse}, 503: {"model": ErrorResponse}},
    )
    def forecast(request: Request, body: ForecastRequest) -> dict[str, Any]:
        d = get_dataset(request, body.dataset_id)
        return request.app.state.forecasts.forecast(d, body.category, body.horizon, body.models)

    @app.get("/benchmark", response_model=BenchmarkResponse)
    def benchmark(request: Request) -> dict[str, Any]:
        return request.app.state.benchmark

    @app.get("/benchmark/lstm", response_model=LstmBenchmarkResponse)
    def benchmark_lstm(request: Request) -> dict[str, Any]:
        """Hourly LSTM test-set metrics against seasonal naive (same hour last week)."""
        return request.app.state.lstm_benchmark

    return app


async def _read_upload(request: Request) -> bytes:
    """Read the single CSV file part, enforcing the size cap while streaming. Never touches disk."""
    if not request.headers.get("content-type", "").startswith("multipart/form-data"):
        raise ApiError(400, f"Send the CSV as multipart/form-data in a field named '{UPLOAD_FIELD}'.")
    body_cap = MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES
    too_big = ApiError(413, f"File too large. The maximum upload size is {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.")
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > body_cap:
        raise too_big

    async def capped() -> AsyncGenerator[bytes, None]:
        received = 0
        async for chunk in request.stream():
            received += len(chunk)
            if received > body_cap:
                raise too_big
            yield chunk

    parser = InMemoryMultiPartParser(request.headers, capped(), max_files=1, max_fields=10)
    try:
        form = await parser.parse()
    except MultiPartException as exc:
        raise ApiError(400, f"Could not read the upload: {exc.message}") from exc
    try:
        part = form.get(UPLOAD_FIELD)
        if not isinstance(part, UploadFile):
            raise ApiError(400, f"No file found. Send the CSV in a multipart field named '{UPLOAD_FIELD}'.")
        content = await part.read()
        request.state.upload_filename = part.filename
    finally:
        await form.close()
    if len(content) > MAX_UPLOAD_BYTES:
        raise too_big
    if not content.strip():
        raise ApiError(400, "Invalid CSV: The file is empty.")
    return content


app = create_app()
