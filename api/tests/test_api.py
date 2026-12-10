"""End-to-end API tests with FastAPI's TestClient.

Live forecasts here use fast models (SeasonalNaive, ETS, LSTM on a short hourly series) so the
suite runs in seconds; Prophet and SARIMA are covered by the forecasting tests and benchmark.
"""

from __future__ import annotations

import io
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.config import MAX_UPLOAD_BYTES, Settings
from app.forecasting.io import PRODUCTS, load_sales_csv
from app.main import BENCHMARK_PATH, LSTM_METRICS_PATH, SAMPLE_FORECASTS_PATH, create_app
from app.store import LRUCache, UploadStore

API_DIR = Path(__file__).resolve().parents[1]


def make_settings(data_dir: Path, **overrides) -> Settings:
    base = dict(
        allowed_origins=("http://allowed.example",),
        data_dir=data_dir,
        upload_ttl_seconds=3600,
        max_uploads=5,
        forecast_cache_size=16,
        max_forecast_history=5000,
        max_concurrent_forecasts=1,
    )
    base.update(overrides)
    return Settings(**base)


@pytest.fixture(scope="module")
def client():
    data_dir = API_DIR.parent / "data"
    if not data_dir.is_dir():
        pytest.skip(f"sample data not found at {data_dir}")
    with TestClient(create_app(make_settings(data_dir))) as c:
        yield c


def csv_bytes(frame: pd.DataFrame, date_format: str) -> bytes:
    out = frame.copy()
    out.insert(0, "datum", out.index.strftime(date_format))
    return out.to_csv(index=False).encode()


def synthetic(freq: str, periods: int, start: str = "2020-01-06") -> pd.DataFrame:
    """Non-negative series with a daily and weekly pattern plus noise (seeded)."""
    rng = np.random.default_rng(0)
    pd_freq = {"hourly": "h", "daily": "D", "monthly": "ME"}[freq]
    idx = pd.date_range(start, periods=periods, freq=pd_freq)
    t = np.arange(periods)
    data = {}
    for i, p in enumerate(PRODUCTS):
        season = 5 + 3 * np.sin(2 * np.pi * t / (24 if freq == "hourly" else 7)) + i
        data[p] = np.round(np.clip(season + rng.normal(0, 1, periods), 0, None), 2)
    return pd.DataFrame(data, index=idx)


def upload(client: TestClient, content: bytes, name: str = "sales.csv"):
    return client.post("/upload", files={"file": (name, content, "text/csv")})


# ---------------------------------------------------------------------------------------------
# Basics
# ---------------------------------------------------------------------------------------------


def test_health(client):
    assert client.get("/health").json() == {"status": "ok"}


def test_import_does_not_load_heavy_libraries():
    code = (
        "import sys, app.main; "
        "heavy = [m for m in ('prophet', 'onnxruntime', 'statsmodels', 'cmdstanpy') if m in sys.modules]; "
        "print(','.join(heavy))"
    )
    out = subprocess.run([sys.executable, "-c", code], cwd=API_DIR, capture_output=True, text=True, check=True)
    assert out.stdout.strip() == ""


def test_list_datasets(client, data_dir):
    datasets = client.get("/datasets").json()["datasets"]
    assert [d["dataset_id"] for d in datasets] == ["sample-daily", "sample-weekly", "sample-monthly"]
    daily = datasets[0]
    raw = load_sales_csv(data_dir / "salesdaily.csv")
    assert daily["rows"] == len(raw)
    assert daily["frequency"] == "daily"
    assert daily["precomputed_horizon"] == 28
    assert daily["expires_at"] is None


def test_benchmark_serves_file(client):
    assert client.get("/benchmark").json() == json.loads(BENCHMARK_PATH.read_text())


def test_lstm_benchmark_serves_file(client):
    res = client.get("/benchmark/lstm")
    assert res.status_code == 200
    body = res.json()
    assert body == json.loads(LSTM_METRICS_PATH.read_text())
    for rows in (body["test_one_step"], body["test_24h_recursive"]["rows"]):
        pairs = {(r["product"], r["model"]) for r in rows}
        assert pairs == {(p, m) for p in PRODUCTS for m in ("LSTM", "SeasonalNaive168")}
        for r in rows:
            assert all(np.isfinite(r[k]) and r[k] >= 0 for k in ("mae", "rmse", "smape"))


def test_cors_uses_allowed_origins(client):
    ok = client.get("/health", headers={"Origin": "http://allowed.example"})
    assert ok.headers.get("access-control-allow-origin") == "http://allowed.example"
    other = client.get("/health", headers={"Origin": "http://evil.example"})
    assert "access-control-allow-origin" not in other.headers


def test_unknown_dataset_is_404(client):
    r = client.get("/datasets/doesnotexist/summary")
    assert r.status_code == 404
    assert "not found" in r.json()["detail"]


def test_dataset_id_with_path_characters_is_rejected(client):
    assert client.get("/datasets/..%2F..%2Fetc/summary").status_code in (404, 422)
    assert client.post("/forecast", json={"dataset_id": "../x", "category": "R03"}).status_code == 422


# ---------------------------------------------------------------------------------------------
# Upload
# ---------------------------------------------------------------------------------------------


def test_upload_daily_file(client, data_dir):
    content = (data_dir / "salesdaily.csv").read_bytes()
    r = upload(client, content, "salesdaily.csv")
    assert r.status_code == 200, r.text
    body = r.json()
    raw = load_sales_csv(io.BytesIO(content))
    assert body["frequency"] == "daily"
    assert body["rows"] == len(raw)
    assert body["start"].startswith("2014-01-02")
    assert body["source"] == "upload"
    assert body["expires_at"] is not None
    assert len(body["dataset_id"]) >= 16
    cols = {c["category"]: c for c in body["columns"]}
    for p in PRODUCTS:
        assert cols[p]["total"] == pytest.approx(raw[p].sum(), abs=1e-3)
        assert cols[p]["max"] == pytest.approx(raw[p].max())
        assert cols[p]["zero_periods"] == int((raw[p] == 0).sum())
    # The new id works for the other endpoints.
    assert client.get(f"/datasets/{body['dataset_id']}/summary").status_code == 200


def test_upload_stays_in_memory(client, data_dir, monkeypatch):
    def no_disk(self, *args, **kwargs):
        raise AssertionError("upload rolled over to a temporary file on disk")

    monkeypatch.setattr(tempfile.SpooledTemporaryFile, "rollover", no_disk)
    content = (data_dir / "saleshourly.csv").read_bytes()
    assert len(content) > 1024 * 1024  # bigger than Starlette's default 1 MB spool
    r = upload(client, content)
    assert r.status_code == 200, r.text
    assert r.json()["frequency"] == "hourly"


@pytest.mark.parametrize(
    "content, fragment",
    [
        (b"datum,M01AB\n1/2/2014,3\n", "Missing required column(s): M01AE"),
        (
            b"datum,M01AB,M01AE,N02BA,N02BE,N05B,N05C,R03,R06\n1/2/2014,x,1,1,1,1,1,1,1\n1/3/2014,1,1,1,1,1,1,1,1\n",
            "column 'M01AB' has non-numeric value(s)",
        ),
        (
            b"datum,M01AB,M01AE,N02BA,N02BE,N05B,N05C,R03,R06\nnot-a-date,1,1,1,1,1,1,1,1\n",
            "not valid dates",
        ),
        (
            b"datum,M01AB,M01AE,N02BA,N02BE,N05B,N05C,R03,R06\n1/2/2014,1,1,1,1,1,1,1,1\n1/2/2014,1,1,1,1,1,1,1,1\n",
            "Duplicate dates",
        ),
        (
            b"datum,M01AB,M01AE,N02BA,N02BE,N05B,N05C,R03,R06\n1/1/2014,1,1,1,1,1,1,1,1\n1/1/2015,1,1,1,1,1,1,1,1\n",
            "not hourly, daily, weekly or monthly",
        ),
        (b"   \n", "empty"),
        (b"\xff\xfe\x00bad", "not UTF-8"),
    ],
)
def test_upload_bad_csv_returns_readable_400(client, content, fragment):
    r = upload(client, content)
    assert r.status_code == 400
    assert fragment in r.json()["detail"]
    assert r.json()["detail"].startswith("Invalid CSV")


def test_upload_requires_multipart(client):
    r = client.post("/upload", content=b"datum\n", headers={"Content-Type": "text/csv"})
    assert r.status_code == 400
    assert "multipart/form-data" in r.json()["detail"]


def test_upload_requires_file_field(client):
    r = client.post("/upload", files={"other": ("a.csv", b"x", "text/csv")})
    assert r.status_code == 400
    assert "field named 'file'" in r.json()["detail"]


def test_upload_too_large_is_413(client):
    r = upload(client, b"a" * (MAX_UPLOAD_BYTES + 1))
    assert r.status_code == 413
    assert "5 MB" in r.json()["detail"]


# ---------------------------------------------------------------------------------------------
# Upload store and cache
# ---------------------------------------------------------------------------------------------


def test_upload_store_expires_and_evicts():
    now = [0.0]
    removed: list[str] = []
    store = UploadStore(ttl_seconds=60, capacity=2, on_remove=removed.append, clock=lambda: now[0])
    frame = synthetic("daily", 30)
    a = store.add("a.csv", "daily", frame)
    now[0] = 1
    b = store.add("b.csv", "daily", frame)
    now[0] = 2
    c = store.add("c.csv", "daily", frame)  # evicts a, the closest to expiry
    assert store.get(a.dataset_id) is None and removed == [a.dataset_id]
    assert store.get(b.dataset_id) is not None
    now[0] = 61.5  # b expired (deadline 61), c still alive (deadline 62)
    assert store.get(b.dataset_id) is None
    assert store.get(c.dataset_id) is not None
    assert removed == [a.dataset_id, b.dataset_id]


def test_lru_cache_evicts_least_recent_and_drops_dataset():
    cache: LRUCache[tuple, int] = LRUCache(2)
    cache.put(("x", 1), 1)
    cache.put(("y", 1), 2)
    cache.get(("x", 1))
    cache.put(("z", 1), 3)  # evicts y
    assert cache.get(("y", 1)) is None and cache.get(("x", 1)) == 1
    cache.drop_dataset("x")
    assert cache.get(("x", 1)) is None and cache.get(("z", 1)) == 3


# ---------------------------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------------------------


def test_summary_daily_sample(client, data_dir):
    body = client.get("/datasets/sample-daily/summary").json()
    raw = load_sales_csv(data_dir / "salesdaily.csv")
    kpis = body["kpis"]
    assert kpis["total_units"] == pytest.approx(raw.to_numpy().sum(), abs=1e-2)
    by_cat = raw.sum()
    assert kpis["top_category"]["category"] == by_cat.idxmax()
    assert sum(s["share"] for s in kpis["share_by_category"]) == pytest.approx(1, abs=1e-3)
    assert kpis["average_per_period"]["label"] == "Average units per day"
    assert kpis["average_per_period"]["value"] == pytest.approx(raw.to_numpy().sum() / len(raw), abs=1e-3)

    totals = raw.sum(axis=1)
    cur, prev = totals.iloc[-7:].sum(), totals.iloc[-14:-7].sum()
    g = kpis["growth"]
    assert g["label"] == "Last 7 days vs previous 7 days"
    assert g["growth_pct"] == pytest.approx((cur - prev) / prev * 100, abs=1e-3)

    profiles = {p["kind"]: p for p in body["seasonality"]}
    assert set(profiles) == {"weekday", "month"}
    weekday = profiles["weekday"]["buckets"]
    assert [b["label"] for b in weekday][:2] == ["Monday", "Tuesday"]
    mondays = totals[totals.index.dayofweek == 0]
    assert weekday[0]["total"] == pytest.approx(mondays.mean(), abs=1e-3)
    assert weekday[0]["periods"] == len(mondays)


def test_summary_labels_follow_frequency(client):
    weekly = client.get("/datasets/sample-weekly/summary").json()
    assert weekly["kpis"]["average_per_period"]["label"] == "Average units per week"
    assert weekly["kpis"]["growth"]["label"] == "Last 52 weeks vs previous 52 weeks"
    assert [p["kind"] for p in weekly["seasonality"]] == ["month"]
    monthly = client.get("/datasets/sample-monthly/summary").json()
    assert monthly["kpis"]["average_per_period"]["label"] == "Average units per month"


def test_summary_hourly_upload_has_hour_profile(client):
    frame = synthetic("hourly", 24 * 21)
    body = upload(client, csv_bytes(frame, "%m/%d/%Y %H:%M")).json()
    summary = client.get(f"/datasets/{body['dataset_id']}/summary").json()
    kinds = [p["kind"] for p in summary["seasonality"]]
    assert kinds == ["hour", "weekday", "month"]
    hour = summary["seasonality"][0]["buckets"]
    assert len(hour) == 24
    assert hour[6]["total"] == pytest.approx(frame[frame.index.hour == 6].sum(axis=1).mean(), abs=1e-3)
    assert summary["kpis"]["average_per_period"]["label"] == "Average units per hour"


def test_summary_growth_unavailable_for_short_data(client):
    body = upload(client, csv_bytes(synthetic("monthly", 15), "%Y-%m-%d")).json()
    kpis = client.get(f"/datasets/{body['dataset_id']}/summary").json()["kpis"]
    assert kpis["growth"] is None
    assert "24 months" in kpis["growth_unavailable_reason"]


# ---------------------------------------------------------------------------------------------
# Series
# ---------------------------------------------------------------------------------------------


def test_series_default_returns_all_categories_and_total(client, data_dir):
    body = client.get("/datasets/sample-daily/series").json()
    raw = load_sales_csv(data_dir / "salesdaily.csv")
    assert set(body["series"]) == set(PRODUCTS) | {"total"}
    assert len(body["dates"]) == len(raw)
    assert body["series"]["R03"][1] == pytest.approx(raw["R03"].iloc[1])


def test_series_filter_and_aggregate(client, data_dir):
    params = {"category": "N02BE", "start": "2019-01-01", "end": "2019-10-08", "agg": "monthly"}
    body = client.get("/datasets/sample-daily/series", params=params).json()
    raw = load_sales_csv(data_dir / "salesdaily.csv")["N02BE"]
    jan = raw["2019-01-01":"2019-01-31"].sum()
    assert body["frequency"] == "monthly" and body["source_frequency"] == "daily"
    assert list(body["series"]) == ["N02BE"]
    assert body["dates"][0].startswith("2019-01-31")
    assert body["series"]["N02BE"][0] == pytest.approx(jan, abs=1e-3)
    assert [d[:10] for d in body["partial_periods"]] == ["2019-10-31"]


def test_series_total_only(client):
    body = client.get("/datasets/sample-weekly/series", params={"category": "total"}).json()
    assert list(body["series"]) == ["total"]


@pytest.mark.parametrize(
    "dataset, params, fragment",
    [
        ("sample-monthly", {"agg": "daily"}, "Cannot aggregate monthly data to daily"),
        ("sample-weekly", {"agg": "monthly"}, "weeks span month boundaries"),
        ("sample-daily", {"start": "2019-02-01", "end": "2019-01-01"}, "start must be on or before end"),
        ("sample-daily", {"category": "ASPIRIN"}, "Unknown category"),
    ],
)
def test_series_bad_requests(client, dataset, params, fragment):
    r = client.get(f"/datasets/{dataset}/series", params=params)
    assert r.status_code == 400
    assert fragment in r.json()["detail"]


# ---------------------------------------------------------------------------------------------
# Forecast
# ---------------------------------------------------------------------------------------------


def test_forecast_sample_serves_precomputed(client):
    r = client.post("/forecast", json={"dataset_id": "sample-daily", "category": "M01AB"})
    assert r.status_code == 200, r.text
    body = r.json()
    stored = json.loads(SAMPLE_FORECASTS_PATH.read_text())["datasets"]["daily"]["products"]["M01AB"]
    bench = json.loads(BENCHMARK_PATH.read_text())["results"]["daily"]["M01AB"]
    assert body["source"] == "precomputed"
    assert body["horizon"] == 28
    assert body["best_model"] == stored["best_model"] == bench["best_model"]
    assert [m["model"] for m in body["models"]] == ["SeasonalNaive", "ETS", "SARIMA", "Prophet"]
    for m in body["models"]:
        assert m["forecast"]["forecast"] == stored["forecasts"][m["model"]]["forecast"]
        assert m["forecast"]["lower_80"] == stored["forecasts"][m["model"]]["lower_80"]
        expected = next(r for r in bench["models"] if r["model"] == m["model"])["metrics"]
        assert m["metrics"] == expected
        assert len(m["folds"]) == 3


def test_forecast_sample_model_subset_recomputes_best(client):
    body = client.post(
        "/forecast", json={"dataset_id": "sample-weekly", "category": "N02BE", "models": ["SeasonalNaive", "ETS"]}
    ).json()
    bench = json.loads(BENCHMARK_PATH.read_text())["results"]["weekly"]["N02BE"]
    mase = {r["model"]: r["metrics"]["mase"] for r in bench["models"]}
    assert body["best_model"] == min(["SeasonalNaive", "ETS"], key=mase.get)


def test_forecast_sample_other_horizon_is_computed(client):
    body = client.post(
        "/forecast",
        json={"dataset_id": "sample-monthly", "category": "R06", "horizon": 3, "models": ["SeasonalNaive"]},
    ).json()
    assert body["source"] == "computed"
    assert body["horizon"] == 3
    fc = body["models"][0]["forecast"]
    assert len(fc["dates"]) == 3
    assert all(lo <= f <= hi for lo, f, hi in zip(fc["lower_80"], fc["forecast"], fc["upper_80"]))


def test_forecast_upload_live_and_cached(client):
    frame = synthetic("daily", 200)
    dataset_id = upload(client, csv_bytes(frame, "%m/%d/%Y")).json()["dataset_id"]
    req = {"dataset_id": dataset_id, "category": "N05B", "horizon": 14, "models": ["SeasonalNaive", "ETS"]}
    first = client.post("/forecast", json=req)
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["source"] == "computed"
    assert body["history_used"] == 200
    assert body["best_model"] in ("SeasonalNaive", "ETS")
    for m in body["models"]:
        assert m["status"] == "ok" and m["backtest_status"] == "ok"
        assert len(m["forecast"]["forecast"]) == 14
        assert m["forecast"]["dates"][0].startswith(str((frame.index[-1] + pd.Timedelta(days=1)).date()))
        assert m["metrics"]["mase"] is not None
    # Cached: identical response, including generated_at.
    assert client.post("/forecast", json=req).json() == body


def test_forecast_lstm_on_hourly_upload(client):
    frame = synthetic("hourly", 24 * 30)
    dataset_id = upload(client, csv_bytes(frame, "%m/%d/%Y %H:%M")).json()["dataset_id"]
    r = client.post(
        "/forecast", json={"dataset_id": dataset_id, "category": "R03", "horizon": 24, "models": ["LSTM"]}
    )
    assert r.status_code == 200, r.text
    m = r.json()["models"][0]
    assert m["model"] == "LSTM" and m["status"] == "ok"
    assert len(m["forecast"]["forecast"]) == 24
    assert m["params"]["seq_len"] == 168


def test_forecast_unsupported_model_for_frequency(client):
    r = client.post("/forecast", json={"dataset_id": "sample-daily", "category": "M01AB", "models": ["LSTM"]})
    assert r.status_code == 400
    assert "hourly data only" in r.json()["detail"]


def test_forecast_horizon_too_long_for_data(client):
    dataset_id = upload(client, csv_bytes(synthetic("daily", 40), "%m/%d/%Y")).json()["dataset_id"]
    r = client.post(
        "/forecast",
        json={"dataset_id": dataset_id, "category": "R03", "horizon": 20, "models": ["SeasonalNaive"]},
    )
    assert r.status_code == 400
    assert "Not enough data" in r.json()["detail"]


def test_forecast_horizon_above_max(client):
    r = client.post("/forecast", json={"dataset_id": "sample-monthly", "category": "R03", "horizon": 99})
    assert r.status_code == 400
    assert "at most 36" in r.json()["detail"]


@pytest.mark.parametrize(
    "payload",
    [
        {"dataset_id": "sample-daily", "category": "XYZ"},
        {"dataset_id": "sample-daily", "category": "R03", "models": ["ETS", "ETS"]},
        {"dataset_id": "sample-daily", "category": "R03", "models": ["Magic"]},
        {"dataset_id": "sample-daily", "category": "R03", "horizon": 0},
        {"dataset_id": "sample-daily", "category": "R03", "extra": 1},
    ],
)
def test_forecast_schema_validation(client, payload):
    assert client.post("/forecast", json=payload).status_code == 422
