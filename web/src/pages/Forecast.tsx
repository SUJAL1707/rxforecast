import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Info, Play, Sparkles, TrendingDown, Trophy, Zap } from "lucide-react";
import { Page, PageHeader } from "@/components/PageHeader";
import { ErrorState } from "@/components/States";
import { ForecastChart } from "@/components/charts/ForecastChart";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  api,
  CATEGORY_CODES,
  type Category,
  type DatasetInfo,
  type ForecastRequest,
  type ForecastResponse,
  type ModelName,
} from "@/lib/api";
import { CATEGORIES, DEFAULT_HORIZON, MAX_HORIZON, MODEL_BY_NAME, MODELS, PERIOD_NOUN, SEASON_LENGTH } from "@/lib/catalog";
import { downloadText, toCsv } from "@/lib/csv";
import { useDataset } from "@/lib/dataset";
import { formatDate } from "@/lib/dates";
import { formatNumber, formatPct } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/hooks/useMediaQuery";

export default function Forecast() {
  const { active, isLoading, error } = useDataset();
  if (error) {
    return (
      <Page>
        <ErrorState error={error} title="Could not load datasets" />
      </Page>
    );
  }
  if (isLoading || !active) {
    return (
      <Page>
        <Skeleton className="mb-8 h-14 w-80" />
        <Skeleton className="h-[480px] rounded-2xl" />
      </Page>
    );
  }
  return <ForecastView key={active.dataset_id} dataset={active} />;
}

function supportedModels(ds: DatasetInfo): ModelName[] {
  return MODELS.filter((m) => m.freqs.includes(ds.frequency)).map((m) => m.name);
}

function sameRequest(a: ForecastRequest | null, b: ForecastRequest) {
  return (
    !!a &&
    a.category === b.category &&
    a.horizon === b.horizon &&
    (a.models ?? []).join() === (b.models ?? []).join()
  );
}

function ForecastView({ dataset }: { dataset: DatasetInfo }) {
  const { handleMissing } = useDataset();
  const freq = dataset.frequency;
  const nouns = PERIOD_NOUN[freq][1];
  const defaultHorizon = dataset.precomputed_horizon ?? DEFAULT_HORIZON[freq];
  const allowed = supportedModels(dataset);

  const [category, setCategory] = useState<Category>(CATEGORY_CODES[0]);
  const [horizon, setHorizon] = useState(defaultHorizon);
  const [horizonText, setHorizonText] = useState(String(defaultHorizon));
  const [models, setModels] = useState<ModelName[]>(allowed);
  const draft: ForecastRequest = { dataset_id: dataset.dataset_id, category, horizon, models };
  const precomputed = dataset.source === "sample" && horizon === dataset.precomputed_horizon;
  const [submitted, setSubmitted] = useState<ForecastRequest | null>(precomputed ? draft : null);
  const [hidden, setHidden] = useState<ModelName[]>([]);
  const [intervals, setIntervals] = useState(true);
  const [windowMode, setWindowMode] = useState<"recent" | "all">("recent");

  const horizonError =
    !/^\d+$/.test(horizonText) || horizon < 1
      ? "Enter a whole number of at least 1."
      : horizon > MAX_HORIZON[freq]
        ? `The maximum for ${freq} data is ${MAX_HORIZON[freq]} ${nouns}.`
        : null;

  const fc = useQuery({
    queryKey: ["forecast", submitted],
    queryFn: () => api.forecast(submitted!),
    enabled: !!submitted,
    staleTime: Infinity,
    retry: false,
  });
  const history = useQuery({
    queryKey: ["series", dataset.dataset_id, "category", submitted?.category],
    queryFn: () => api.series(dataset.dataset_id, { category: submitted!.category }),
    enabled: !!submitted,
    staleTime: Infinity,
  });

  useEffect(() => {
    if (fc.error) handleMissing(fc.error);
    if (history.error) handleMissing(history.error);
  }, [fc.error, history.error, handleMissing]);

  const elapsed = useElapsed(fc.isFetching);
  const narrow = useMediaQuery("(max-width: 640px)");
  const dirty = !sameRequest(submitted, draft);
  const canRun = !horizonError && models.length > 0;
  const run = () => {
    if (!canRun) return;
    setHidden([]);
    setSubmitted({ ...draft, models: [...models] });
  };

  const data = fc.data;
  const visible = data ? data.models.map((m) => m.model).filter((m) => !hidden.includes(m)) : [];
  const historyPoints =
    windowMode === "all"
      ? Infinity
      : narrow
        ? Math.max((data?.horizon ?? horizon) * 2, SEASON_LENGTH[freq] * 2, 24)
        : Math.max((data?.horizon ?? horizon) * 4, SEASON_LENGTH[freq] * 3, 60);

  return (
    <Page>
      <PageHeader
        title="Forecast"
        meta={<Badge variant="accent">{dataset.source === "sample" ? `${freq[0].toUpperCase()}${freq.slice(1)} sample` : "Your upload"}</Badge>}
        description="Pick a category, a horizon and the models to compare. Each model is backtested on the most recent data it has not seen before it forecasts."
      />

      <Card className="mb-4">
        <CardContent className="grid gap-5 lg:grid-cols-[minmax(0,14rem)_minmax(0,11rem)_minmax(0,1fr)_auto] lg:items-end">
          <Field label="Category" htmlFor="fc-category">
            <Select value={category} onValueChange={(v) => setCategory(v as Category)}>
              <SelectTrigger id="fc-category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CATEGORIES.map((c) => (
                  <SelectItem key={c.code} value={c.code}>
                    <span className="font-medium">{c.code}</span>
                    <span className="ml-2 text-muted-foreground">{c.name}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field label={`Horizon (${nouns})`} htmlFor="fc-horizon" error={horizonError}>
            <input
              id="fc-horizon"
              inputMode="numeric"
              value={horizonText}
              onChange={(e) => {
                setHorizonText(e.target.value);
                const n = Number(e.target.value);
                if (Number.isInteger(n)) setHorizon(n);
              }}
              aria-invalid={!!horizonError}
              className={cn(
                "h-9 w-full rounded-xl border border-input bg-card px-3 text-sm shadow-micro tabular focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                horizonError && "border-destructive",
              )}
            />
          </Field>

          <fieldset className="min-w-0">
            <legend className="mb-2 text-[13px] font-medium text-muted-foreground">Models</legend>
            <div className="flex flex-wrap gap-2">
              {MODELS.map((m) => {
                const supported = m.freqs.includes(freq);
                const checked = models.includes(m.name);
                const chip = (
                  <label
                    className={cn(
                      "flex h-9 cursor-pointer items-center gap-2 rounded-xl border px-3 text-sm transition-colors",
                      checked ? "border-primary/40 bg-primary-subtle" : "bg-card hover:bg-accent",
                      !supported && "cursor-not-allowed opacity-50",
                    )}
                  >
                    <Checkbox
                      checked={checked}
                      disabled={!supported}
                      onCheckedChange={(v) =>
                        setModels((cur) =>
                          v ? MODELS.map((x) => x.name).filter((n) => n === m.name || cur.includes(n)) : cur.filter((n) => n !== m.name),
                        )
                      }
                    />
                    {m.label}
                  </label>
                );
                return (
                  <Tooltip key={m.name}>
                    <TooltipTrigger asChild>{chip}</TooltipTrigger>
                    <TooltipContent>
                      {supported ? m.description : `${m.label} supports ${m.freqs.join(", ")} data only. This dataset is ${freq}.`}
                    </TooltipContent>
                  </Tooltip>
                );
              })}
            </div>
          </fieldset>

          <Button onClick={run} disabled={!canRun || (fc.isFetching && !dirty)} className="lg:mb-0">
            <Play /> {fc.isFetching && !dirty ? "Running…" : "Run forecast"}
          </Button>

          <p className="flex items-center gap-1.5 text-xs text-muted-foreground lg:col-span-4">
            {precomputed ? (
              <>
                <Zap className="size-3.5 text-primary" /> Precomputed for the sample data at {dataset.precomputed_horizon} {nouns}, so
                results load instantly.
              </>
            ) : (
              <>
                <Info className="size-3.5" /> Runs live on the server: a rolling backtest plus a final fit for each model. This can take up to a
                minute.
              </>
            )}
            {models.length === 0 && <span className="text-destructive-foreground"> Select at least one model.</span>}
          </p>
        </CardContent>
      </Card>

      {!submitted ? (
        <Card>
          <CardContent className="flex flex-col items-center py-16 text-center">
            <Sparkles className="mb-3 size-5 text-muted-foreground" />
            <p className="font-medium">Ready when you are</p>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">Choose your settings above and run the forecast.</p>
          </CardContent>
        </Card>
      ) : fc.error ? (
        <ErrorState title="The forecast failed" error={fc.error} onRetry={() => fc.refetch()} />
      ) : fc.isFetching || !data ? (
        <Card>
          <CardContent>
            <div className="mb-4 flex items-center justify-between text-sm">
              <span className="text-muted-foreground">
                {precomputed ? "Loading forecast…" : `Backtesting and fitting ${submitted.models?.length ?? 0} models…`}
              </span>
              {elapsed >= 2 && <span className="text-xs text-subtle-foreground tabular">{elapsed}s</span>}
            </div>
            <Skeleton className="h-[380px]" />
          </CardContent>
        </Card>
      ) : (
        <Results
          data={data}
          dataset={dataset}
          history={history}
          visible={visible}
          toggle={(m) => setHidden((h) => (h.includes(m) ? h.filter((x) => x !== m) : [...h, m]))}
          intervals={intervals}
          setIntervals={setIntervals}
          windowMode={windowMode}
          setWindowMode={setWindowMode}
          historyPoints={historyPoints}
          chartHeight={narrow ? 300 : 380}
          stale={dirty}
        />
      )}
    </Page>
  );
}

function Results({
  data,
  dataset,
  history,
  visible,
  toggle,
  intervals,
  setIntervals,
  windowMode,
  setWindowMode,
  historyPoints,
  chartHeight,
  stale,
}: {
  data: ForecastResponse;
  dataset: DatasetInfo;
  history: ReturnType<typeof useQuery<Awaited<ReturnType<typeof api.series>>>>;
  visible: ModelName[];
  toggle: (m: ModelName) => void;
  intervals: boolean;
  setIntervals: (v: boolean) => void;
  windowMode: "recent" | "all";
  setWindowMode: (v: "recent" | "all") => void;
  historyPoints: number;
  chartHeight: number;
  stale: boolean;
}) {
  const freq = data.frequency;
  const [, nouns] = PERIOD_NOUN[freq];
  const summary = useMemo(() => summarize(data), [data]);
  const failed = data.models.filter((m) => m.status !== "ok");

  const exportForecast = () => {
    const rows: (string | number)[][] = [["date", "model", "forecast", "lower_80", "upper_80"]];
    for (const m of data.models) {
      if (!m.forecast) continue;
      m.forecast.dates.forEach((d, i) =>
        rows.push([d.slice(0, freq === "hourly" ? 16 : 10).replace("T", " "), m.model, m.forecast!.forecast[i], m.forecast!.lower_80[i], m.forecast!.upper_80[i]]),
      );
    }
    downloadText(`forecast_${data.dataset_id}_${data.category}_h${data.horizon}.csv`, toCsv(rows));
  };
  const exportMetrics = () => {
    const rows: (string | number)[][] = [["model", "status", "mae", "rmse", "smape_pct", "mase", "coverage_80", "best"]];
    for (const m of data.models) {
      const x = m.metrics;
      rows.push([m.model, m.backtest_status, x?.mae ?? "", x?.rmse ?? "", x?.smape ?? "", x?.mase ?? "", x?.coverage_80 ?? "", m.model === data.best_model ? "yes" : ""]);
    }
    downloadText(`metrics_${data.dataset_id}_${data.category}_h${data.horizon}.csv`, toCsv(rows));
  };

  return (
    <div className={cn("flex flex-col gap-4 animate-in fade-in-0 duration-300", stale && "opacity-70")}>
      {stale && (
        <p className="text-xs text-muted-foreground">Settings changed. Run the forecast again to update these results.</p>
      )}

      <div
        className={cn(
          "flex items-start gap-3 rounded-2xl border p-4 sm:p-5",
          summary.tone === "win" && "border-success/25 bg-success-subtle",
          summary.tone === "loss" && "border-warning-foreground/25 bg-warning-subtle",
          summary.tone === "neutral" && "bg-card",
        )}
      >
        {summary.tone === "win" ? (
          <Trophy className="mt-0.5 size-5 shrink-0 text-success-foreground" />
        ) : summary.tone === "loss" ? (
          <TrendingDown className="mt-0.5 size-5 shrink-0 text-warning-foreground" />
        ) : (
          <Info className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
        )}
        <div>
          <p className="font-semibold text-balance">{summary.headline}</p>
          <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{summary.detail}</p>
        </div>
      </div>

      <Card>
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>
              {data.category} · {CATEGORIES.find((c) => c.code === data.category)?.name}
            </CardTitle>
            <CardDescription>
              {data.horizon} {nouns} ahead from {formatDate(data.last_observation, freq)}. Shaded bands are 80% prediction intervals.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Tabs value={windowMode} onValueChange={(v) => setWindowMode(v as "recent" | "all")}>
              <TabsList>
                <TabsTrigger value="recent">Recent</TabsTrigger>
                <TabsTrigger value="all">All history</TabsTrigger>
              </TabsList>
            </Tabs>
            <Button variant="outline" size="sm" onClick={exportForecast}>
              <Download /> Export CSV
            </Button>
          </div>
        </CardHeader>
        <CardContent className="pt-4">
          <div className="mb-3 flex flex-wrap items-center gap-x-1 gap-y-2">
            <span className="mr-2 flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="h-0.5 w-4 rounded-full bg-[var(--chart-history)]" /> Actual
            </span>
            {data.models
              .filter((m) => m.status === "ok")
              .map((m) => {
                const on = visible.includes(m.model);
                return (
                  <button
                    key={m.model}
                    onClick={() => toggle(m.model)}
                    aria-pressed={on}
                    className={cn(
                      "flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs transition-[opacity,background-color] hover:bg-accent",
                      !on && "opacity-40",
                    )}
                  >
                    <span
                      className="h-0.5 w-4 rounded-full"
                      style={{
                        background: MODEL_BY_NAME[m.model].baseline
                          ? `repeating-linear-gradient(90deg, ${MODEL_BY_NAME[m.model].color} 0 4px, transparent 4px 6px)`
                          : MODEL_BY_NAME[m.model].color,
                      }}
                    />
                    <span className={on ? "text-foreground" : "text-muted-foreground"}>{MODEL_BY_NAME[m.model].label}</span>
                    {m.model === data.best_model && <Badge variant="success" className="px-1.5 py-0 text-[10px]">Best</Badge>}
                  </button>
                );
              })}
            <label className="ml-auto flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <Checkbox checked={intervals} onCheckedChange={(v) => setIntervals(!!v)} /> 80% intervals
            </label>
          </div>
          {history.error ? (
            <ErrorState error={history.error} title="Could not load the history" onRetry={() => history.refetch()} />
          ) : !history.data ? (
            <Skeleton className="h-[380px]" />
          ) : (
            <ForecastChart
              history={history.data}
              forecast={data}
              visible={visible}
              showIntervals={intervals}
              historyPoints={historyPoints}
              height={chartHeight}
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Backtest accuracy</CardTitle>
            <CardDescription>
              Mean over {data.backtest.n_folds} rolling-origin folds of {data.backtest.horizon} {nouns} each. Lower is better.
            </CardDescription>
          </div>
          <Button variant="ghost" size="sm" onClick={exportMetrics}>
            <Download /> Metrics CSV
          </Button>
        </CardHeader>
        <CardContent className="pt-3">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Model</TableHead>
                <MetricHead
                  label="MASE"
                  tip="Mean absolute scaled error: MAE divided by the in-sample seasonal naive MAE. Below 1 beats a naive repeat of last season. Used to pick the best model."
                />
                <MetricHead label="MAE" tip="Mean absolute error, in units." />
                <MetricHead label="RMSE" tip="Root mean squared error, in units. Penalises large misses more than MAE." />
                <MetricHead label="sMAPE" tip="Symmetric mean absolute percentage error. Unstable when actual values are near zero." />
                <MetricHead label="80% coverage" tip="Share of actual values that fell inside the 80% interval. Close to 80% is well calibrated." />
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...data.models]
                .sort((a, b) => (a.metrics?.mase ?? Infinity) - (b.metrics?.mase ?? Infinity))
                .map((m) => {
                  const best = m.model === data.best_model;
                  const x = m.metrics;
                  return (
                    <TableRow key={m.model} className={cn(best && "bg-primary-subtle hover:bg-primary-subtle")}>
                      <TableCell>
                        <span className="flex items-center gap-2 whitespace-nowrap">
                          <span className="h-0.5 w-3 rounded-full" style={{ background: MODEL_BY_NAME[m.model].color }} />
                          <span className="font-medium">{MODEL_BY_NAME[m.model].label}</span>
                          {best && (
                            <Badge variant="success">
                              <Trophy /> Best
                            </Badge>
                          )}
                          {MODEL_BY_NAME[m.model].baseline && <Badge variant="neutral">Baseline</Badge>}
                        </span>
                        {m.backtest_status !== "ok" && (
                          <span className="mt-1 block max-w-xs text-xs text-destructive-foreground">{m.backtest_error}</span>
                        )}
                      </TableCell>
                      <NumCell v={x?.mase} strong={best} digits={3} />
                      <NumCell v={x?.mae} />
                      <NumCell v={x?.rmse} />
                      <NumCell v={x?.smape} pct />
                      <NumCell v={x?.coverage_80 != null ? x.coverage_80 * 100 : null} pct digits={0} />
                    </TableRow>
                  );
                })}
            </TableBody>
          </Table>
          {failed.length > 0 && (
            <ul className="mt-4 space-y-1 text-xs text-destructive-foreground">
              {failed.map((m) => (
                <li key={m.model}>
                  {MODEL_BY_NAME[m.model].label} produced no forecast: {m.error}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 text-xs leading-5 text-subtle-foreground">
            {data.source === "precomputed" ? "Precomputed" : "Computed live"} {formatDate(data.generated_at.slice(0, 10), "daily")} on{" "}
            {data.history_used.toLocaleString()} observations up to {formatDate(data.last_observation, freq)}. {data.best_model_reason}{" "}
            Dataset: {dataset.name}.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

interface Summary {
  tone: "win" | "loss" | "neutral";
  headline: string;
  detail: string;
}

function pctText(p: number) {
  return `${p < 1 ? p.toFixed(1) : Math.round(p)}%`;
}

/** Plain-English verdict computed from the backtest metrics in the response. */
function summarize(fc: ForecastResponse): Summary {
  const label = (m: ModelName) => MODEL_BY_NAME[m].label;
  const scored = fc.models.filter((m) => m.status === "ok" && m.metrics?.mase != null);
  const naive = fc.models.find((m) => m.model === "SeasonalNaive" && m.metrics?.mase != null);
  const best = fc.best_model ? fc.models.find((m) => m.model === fc.best_model) : undefined;
  if (!best?.metrics?.mase) {
    return { tone: "neutral", headline: "No model could be ranked", detail: fc.best_model_reason };
  }
  const bm = best.metrics.mase;
  if (!naive) {
    return {
      tone: "neutral",
      headline: `${label(best.model)} has the lowest error (MASE ${formatNumber(bm, 3)})`,
      detail: "Add the seasonal naive baseline to see how much it improves on simply repeating last season.",
    };
  }
  const nm = naive.metrics!.mase!;
  if (best.model !== "SeasonalNaive") {
    const p = ((nm - bm) / nm) * 100;
    return {
      tone: "win",
      headline: `${label(best.model)} beats the naive baseline by ${pctText(p)}`,
      detail: `Its MASE is ${formatNumber(bm, 3)} against ${formatNumber(nm, 3)} for seasonal naive, averaged over ${fc.backtest.n_folds} backtest folds of ${fc.backtest.horizon} ${PERIOD_NOUN[fc.frequency][1]}.`,
    };
  }
  const others = scored.filter((m) => m.model !== "SeasonalNaive").sort((a, b) => a.metrics!.mase! - b.metrics!.mase!);
  if (!others.length) {
    return { tone: "neutral", headline: "Only the naive baseline produced a backtest", detail: fc.best_model_reason };
  }
  const r = others[0];
  const p = ((r.metrics!.mase! - nm) / nm) * 100;
  return {
    tone: "loss",
    headline: `No model beat the naive baseline on ${fc.category}`,
    detail: `Seasonal naive has a MASE of ${formatNumber(nm, 3)}. The closest challenger, ${label(r.model)}, is ${pctText(p)} worse at ${formatNumber(r.metrics!.mase!, 3)}. For this series, repeating last season is the honest choice.`,
  };
}

function MetricHead({ label, tip }: { label: string; tip: string }) {
  return (
    <TableHead className="text-right">
      <Tooltip>
        <TooltipTrigger className="cursor-help underline decoration-dotted underline-offset-4">{label}</TooltipTrigger>
        <TooltipContent>{tip}</TooltipContent>
      </Tooltip>
    </TableHead>
  );
}

function NumCell({ v, pct, strong, digits = 2 }: { v: number | null | undefined; pct?: boolean; strong?: boolean; digits?: number }) {
  return (
    <TableCell className={cn("text-right tabular", strong && "font-semibold")}>
      {pct ? formatPct(v, digits) : formatNumber(v, digits)}
    </TableCell>
  );
}

function Field({ label, htmlFor, error, children }: { label: string; htmlFor: string; error?: string | null; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <label htmlFor={htmlFor} className="mb-2 block text-[13px] font-medium text-muted-foreground">
        {label}
      </label>
      {children}
      {error && <p className="mt-1.5 text-xs text-destructive-foreground">{error}</p>}
    </div>
  );
}

function useElapsed(running: boolean) {
  const [s, setS] = useState(0);
  useEffect(() => {
    if (!running) return;
    setS(0);
    const start = Date.now();
    const t = setInterval(() => setS(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(t);
  }, [running]);
  return s;
}

