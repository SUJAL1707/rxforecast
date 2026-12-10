/**
 * Typed client for the FastAPI service in /api. The base URL comes from VITE_API_URL only.
 * Every failure surfaces as an ApiError carrying the server's message; nothing is substituted.
 */

export const CATEGORY_CODES = ["M01AB", "M01AE", "N02BA", "N02BE", "N05B", "N05C", "R03", "R06"] as const;
export type Category = (typeof CATEGORY_CODES)[number];
export const MODEL_NAMES = ["SeasonalNaive", "ETS", "SARIMA", "Prophet", "LSTM"] as const;
export type ModelName = (typeof MODEL_NAMES)[number];
export type Frequency = "hourly" | "daily" | "weekly" | "monthly";
export type Status = "ok" | "unavailable" | "failed";

export interface ColumnSummary {
  category: Category;
  total: number;
  mean: number;
  min: number;
  max: number;
  zero_periods: number;
}

export interface DatasetInfo {
  dataset_id: string;
  source: "sample" | "upload";
  name: string;
  frequency: Frequency;
  start: string;
  end: string;
  rows: number;
  categories: Category[];
  expires_at: string | null;
  precomputed_horizon: number | null;
}

export interface UploadResponse extends DatasetInfo {
  columns: ColumnSummary[];
}

export interface SeriesResponse {
  dataset_id: string;
  frequency: Frequency;
  source_frequency: Frequency;
  start: string | null;
  end: string | null;
  dates: string[];
  series: Record<string, number[]>;
  partial_periods: string[];
}

export interface Metrics {
  mae: number | null;
  rmse: number | null;
  smape: number | null;
  mase: number | null;
  coverage_80: number | null;
}

export interface ForecastSeries {
  dates: string[];
  forecast: number[];
  lower_80: number[];
  upper_80: number[];
}

export interface ModelResult {
  model: ModelName;
  status: Status;
  error: string | null;
  forecast: ForecastSeries | null;
  params: Record<string, unknown>;
  backtest_status: Status;
  backtest_error: string | null;
  metrics: Metrics | null;
}

export interface ForecastResponse {
  dataset_id: string;
  category: Category;
  frequency: Frequency;
  horizon: number;
  source: "precomputed" | "computed";
  generated_at: string;
  last_observation: string;
  history_used: number;
  backtest: { n_folds: number; horizon: number; season_length: number; description: string };
  models: ModelResult[];
  best_model: ModelName | null;
  best_model_reason: string;
}

export interface ForecastRequest {
  dataset_id: string;
  category: Category;
  horizon?: number;
  models?: ModelName[];
}

export interface BenchmarkModelSummary {
  products_evaluated: number;
  products_failed: number;
  mean_mase: number | null;
  median_mase: number | null;
  best_model_count: number;
  beats_seasonal_naive: number | null;
}

export interface BenchmarkModelRow {
  model: ModelName;
  status: Status;
  error: string | null;
  metrics: Metrics | null;
}

export interface BenchmarkProduct {
  freq: Frequency;
  horizon: number;
  n_folds: number;
  season_length: number;
  models: BenchmarkModelRow[];
  best_model: ModelName | null;
  best_model_reason: string;
}

export interface BenchmarkDataset {
  file: string;
  season_length: number;
  horizon: number;
  n_observations: number;
  start: string;
  end: string;
  dropped_partial_periods: string[];
}

export interface BenchmarkResponse {
  generated_at: string;
  method: Record<string, string>;
  environment: Record<string, string>;
  datasets: Record<string, BenchmarkDataset>;
  summary: Record<string, Record<string, BenchmarkModelSummary>>;
  max_fit_seconds: Record<string, number>;
  total_seconds: number;
  results: Record<string, Record<string, BenchmarkProduct>>;
}

export interface LstmMetricRow {
  product: Category;
  model: "LSTM" | "SeasonalNaive168";
  mae: number;
  rmse: number;
  smape: number;
}

export interface LstmBenchmarkResponse {
  generated_at: string;
  data: string;
  splits: Record<"train" | "val" | "test", { start: string; end: string; hours: number }>;
  model: { architecture: string; seq_len: number; parameters: number; epochs_run: number; best_epoch: number };
  baseline: string;
  negative_forecasts: string;
  test_one_step: LstmMetricRow[];
  test_24h_recursive: { origins: number; horizon: number; rows: LstmMetricRow[] };
}

export class ConfigError extends Error {}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function baseUrl(): string {
  const raw = import.meta.env.VITE_API_URL;
  if (!raw || !raw.trim()) {
    throw new ConfigError("VITE_API_URL is not set. Copy web/.env.example to web/.env.local and set it.");
  }
  return raw.trim().replace(/\/+$/, "");
}

export function apiConfigError(): string | null {
  try {
    baseUrl();
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

function describeDetail(detail: unknown): string | null {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    // FastAPI request validation (422): [{loc, msg}, ...]
    return detail
      .map((d: { loc?: unknown[]; msg?: string }) => {
        const field = Array.isArray(d.loc) ? d.loc.filter((p) => p !== "body").join(".") : "";
        return field ? `${field}: ${d.msg}` : d.msg;
      })
      .join("; ");
  }
  return null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}${path}`, init);
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError(0, "Could not reach the API. Check your connection and try again.");
  }
  let body: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!res.ok) {
    const detail = describeDetail((body as { detail?: unknown } | null)?.detail);
    throw new ApiError(res.status, detail || `The API responded with HTTP ${res.status}.`);
  }
  if (body === null) throw new ApiError(res.status, "The API returned an empty or invalid response.");
  return body as T;
}

export interface SeriesParams {
  category?: Category | "total";
  start?: string;
  end?: string;
  agg?: Frequency;
}

export const api = {
  health: (signal?: AbortSignal) => request<{ status: "ok" }>("/health", { signal, cache: "no-store" }),
  datasets: () => request<{ datasets: DatasetInfo[] }>("/datasets"),
  series: (datasetId: string, params: SeriesParams = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
    const qs = q.toString();
    return request<SeriesResponse>(`/datasets/${encodeURIComponent(datasetId)}/series${qs ? `?${qs}` : ""}`);
  },
  forecast: (body: ForecastRequest) =>
    request<ForecastResponse>("/forecast", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  benchmark: () => request<BenchmarkResponse>("/benchmark"),
  lstmBenchmark: () => request<LstmBenchmarkResponse>("/benchmark/lstm"),
  upload: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<UploadResponse>("/upload", { method: "POST", body: form });
  },
};
