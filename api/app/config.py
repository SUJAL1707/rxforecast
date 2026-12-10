"""Runtime settings, read once from environment variables. See /api/.env.example."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

API_DIR = Path(__file__).resolve().parents[1]

# Fixed by the API contract, not configurable.
MAX_UPLOAD_BYTES = 5 * 1024 * 1024


def _int(name: str, default: int, minimum: int) -> int:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        value = int(raw)
    except ValueError as exc:
        raise RuntimeError(f"Environment variable {name} must be an integer, got {raw!r}.") from exc
    if value < minimum:
        raise RuntimeError(f"Environment variable {name} must be >= {minimum}, got {value}.")
    return value


@dataclass(frozen=True)
class Settings:
    allowed_origins: tuple[str, ...]
    data_dir: Path
    upload_ttl_seconds: int
    max_uploads: int
    forecast_cache_size: int
    max_forecast_history: int  # 0 = no cap
    max_concurrent_forecasts: int


def load_settings() -> Settings:
    origins = tuple(o.strip().rstrip("/") for o in os.environ.get("ALLOWED_ORIGINS", "").split(",") if o.strip())
    data_dir = Path(os.environ.get("DATA_DIR") or API_DIR.parent / "data").resolve()
    return Settings(
        allowed_origins=origins,
        data_dir=data_dir,
        upload_ttl_seconds=_int("UPLOAD_TTL_SECONDS", 3600, 1),
        max_uploads=_int("MAX_UPLOADS", 20, 1),
        forecast_cache_size=_int("FORECAST_CACHE_SIZE", 64, 1),
        max_forecast_history=_int("MAX_FORECAST_HISTORY", 5000, 0),
        max_concurrent_forecasts=_int("MAX_CONCURRENT_FORECASTS", 1, 1),
    )
