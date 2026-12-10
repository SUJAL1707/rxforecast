import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowDownRight, Info, Trophy } from "lucide-react";
import { Page, PageHeader } from "@/components/PageHeader";
import { ErrorState } from "@/components/States";
import { LstmSection } from "@/components/models/LstmSection";
import { TooltipCard } from "@/components/charts/ChartTooltip";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip as UITooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, CATEGORY_CODES, type BenchmarkResponse, type Frequency, type ModelName } from "@/lib/api";
import { CATEGORY_BY_CODE, FREQ_ORDER, MODEL_BY_NAME, PERIOD_NOUN } from "@/lib/catalog";
import { formatDate } from "@/lib/dates";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

const BASELINE: ModelName = "SeasonalNaive";
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

interface Cell {
  mase: number | null;
  status: string;
  error: string | null;
}
interface Analysis {
  freqs: Frequency[];
  models: Record<string, ModelName[]>;
  /** grid[freq][product][model] */
  grid: Record<string, Record<string, Record<string, Cell>>>;
  best: Record<string, Record<string, ModelName | null>>;
  comparisons: number;
  wins: number;
  losses: { freq: Frequency; product: string; model: ModelName; mase: number; naive: number }[];
  baselineBest: { freq: Frequency; product: string }[];
  series: number;
}

function analyse(b: BenchmarkResponse): Analysis {
  const freqs = FREQ_ORDER.filter((f) => b.results[f]);
  const a: Analysis = { freqs, models: {}, grid: {}, best: {}, comparisons: 0, wins: 0, losses: [], baselineBest: [], series: 0 };
  for (const f of freqs) {
    a.models[f] = Object.keys(b.summary[f] ?? {}) as ModelName[];
    a.grid[f] = {};
    a.best[f] = {};
    for (const p of CATEGORY_CODES) {
      const r = b.results[f][p];
      if (!r) continue;
      a.series += 1;
      a.best[f][p] = r.best_model;
      if (r.best_model === BASELINE) a.baselineBest.push({ freq: f, product: p });
      const row: Record<string, Cell> = {};
      for (const m of r.models) row[m.model] = { mase: m.status === "ok" ? (m.metrics?.mase ?? null) : null, status: m.status, error: m.error };
      a.grid[f][p] = row;
      const naive = row[BASELINE]?.mase;
      if (naive == null) continue;
      for (const m of r.models) {
        const v = row[m.model].mase;
        if (m.model === BASELINE || v == null) continue;
        a.comparisons += 1;
        if (v < naive) a.wins += 1;
        else a.losses.push({ freq: f, product: p, model: m.model, mase: v, naive });
      }
    }
  }
  return a;
}

export default function Models() {
  const q = useQuery({ queryKey: ["benchmark"], queryFn: api.benchmark, staleTime: Infinity });
  const analysis = useMemo(() => (q.data ? analyse(q.data) : null), [q.data]);
  const [freq, setFreq] = useState<Frequency>("daily");

  return (
    <Page>
      <PageHeader
        title="Model performance"
        description="Every model backtested on every category of the built-in daily, weekly and monthly data, plus the hourly LSTM on its held-out test period. The figures come straight from the API's result files, including the cases where a model loses to the naive baseline."
      />
      {q.error ? (
        <ErrorState error={q.error} title="Could not load the benchmark" onRetry={() => q.refetch()} />
      ) : !q.data || !analysis ? (
        <ModelsSkeleton />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Stat label="Series benchmarked" value={String(analysis.series)}>
              {CATEGORY_CODES.length} categories × {analysis.freqs.length} frequencies
            </Stat>
            <Stat label="Model beats baseline" value={`${analysis.wins} / ${analysis.comparisons}`}>
              model-and-series pairs with a lower MASE than seasonal naive
            </Stat>
            <Stat label="Baseline was best" value={`${analysis.baselineBest.length} / ${analysis.series}`}>
              series where nothing beat seasonal naive
            </Stat>
          </div>

          <LossesCard analysis={analysis} />

          <Tabs value={freq} onValueChange={(v) => setFreq(v as Frequency)} className="mt-4">
            <TabsList>
              {analysis.freqs.map((f) => (
                <TabsTrigger key={f} value={f}>
                  {cap(f)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {analysis.freqs.includes(freq) && <FrequencyView key={freq} freq={freq} bench={q.data} analysis={analysis} />}

          <LstmSection />

          <MethodCard bench={q.data} freqs={analysis.freqs} />
        </div>
      )}
    </Page>
  );
}

function LossesCard({ analysis }: { analysis: Analysis }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Where the models lose</CardTitle>
        <CardDescription>
          A model "loses" when its backtest MASE is no better than seasonal naive on the same series.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 md:grid-cols-3 [&>*]:min-w-0">
        {analysis.freqs.map((f) => {
          const losses = analysis.losses.filter((l) => l.freq === f);
          const naiveBest = analysis.baselineBest.filter((b) => b.freq === f);
          return (
            <div key={f} className="rounded-xl border p-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold">{cap(f)}</p>
                <Badge variant={losses.length ? "warning" : "success"}>
                  {losses.length ? `${losses.length} losses` : "No losses"}
                </Badge>
              </div>
              <p className="mt-2 text-[13px] leading-5 text-muted-foreground">
                {naiveBest.length > 0 ? (
                  <>
                    Seasonal naive was the best model on{" "}
                    <span className="font-medium text-foreground">{naiveBest.map((b) => b.product).join(", ")}</span>.
                  </>
                ) : (
                  "At least one model beat seasonal naive on every category."
                )}
              </p>
              {losses.length > 0 && (
                <ul className="mt-3 space-y-1 text-xs">
                  {losses.slice(0, 6).map((l) => (
                    <li key={`${l.product}-${l.model}`} className="flex items-center gap-1.5 text-muted-foreground">
                      <ArrowDownRight className="size-3 shrink-0 text-destructive-foreground" />
                      <span className="text-foreground">{MODEL_BY_NAME[l.model].label}</span> on {l.product}
                      <span className="ml-auto tabular">
                        {formatNumber(l.mase, 2)} vs {formatNumber(l.naive, 2)}
                      </span>
                    </li>
                  ))}
                  {losses.length > 6 && <li className="text-subtle-foreground">and {losses.length - 6} more in the table below</li>}
                </ul>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

function FrequencyView({ freq, bench, analysis }: { freq: Frequency; bench: BenchmarkResponse; analysis: Analysis }) {
  const summary = bench.summary[freq];
  const models = analysis.models[freq];
  const ds = bench.datasets[freq];
  const chartData = models
    .map((m) => ({ model: m, label: MODEL_BY_NAME[m]?.label ?? m, mase: summary[m].mean_mase }))
    .filter((d): d is { model: ModelName; label: string; mase: number } => d.mase != null);
  const bestMean = Math.min(...chartData.map((d) => d.mase));

  return (
    <div className="flex flex-col gap-4 animate-in fade-in-0 duration-300">
      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Mean MASE by model</CardTitle>
            <CardDescription>
              Average over {CATEGORY_CODES.length} categories, {ds.horizon} {PERIOD_NOUN[freq][1]} ahead. Lower is better.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={56 * chartData.length + 24}>
              <BarChart data={chartData} layout="vertical" margin={{ top: 0, right: 48, bottom: 0, left: 0 }} barCategoryGap={14}>
                <CartesianGrid horizontal={false} stroke="var(--chart-grid)" />
                <XAxis type="number" tick={{ fill: "var(--chart-axis)", fontSize: 11 }} tickLine={false} axisLine={false} domain={[0, "auto"]} />
                <YAxis
                  type="category"
                  dataKey="label"
                  tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                  tickLine={false}
                  axisLine={false}
                  width={112}
                />
                <Tooltip
                  cursor={{ fill: "var(--accent)" }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const d = payload[0].payload as (typeof chartData)[number];
                    const s = summary[d.model];
                    return (
                      <TooltipCard
                        title={d.label}
                        rows={[
                          { key: "mean", label: "Mean MASE", color: MODEL_BY_NAME[d.model].color, value: formatNumber(s.mean_mase, 3) },
                          { key: "median", label: "Median MASE", color: "transparent", value: formatNumber(s.median_mase, 3) },
                        ]}
                      />
                    );
                  }}
                />
                <Bar dataKey="mase" radius={[0, 4, 4, 0]} maxBarSize={24} animationDuration={500}>
                  {chartData.map((d) => (
                    <Cell
                      key={d.model}
                      fill={MODEL_BY_NAME[d.model].baseline ? "var(--chart-axis)" : "var(--series-1)"}
                      fillOpacity={d.mase === bestMean || MODEL_BY_NAME[d.model].baseline ? 1 : 0.55}
                    />
                  ))}
                  <LabelList
                    dataKey="mase"
                    position="right"
                    formatter={(v: number) => formatNumber(v, 3)}
                    style={{ fill: "var(--foreground)", fontSize: 12, fontVariantNumeric: "tabular-nums" }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>Summary</CardTitle>
            <CardDescription>
              {ds.n_observations.toLocaleString()} {PERIOD_NOUN[freq][1]} from {formatDate(ds.start, freq)} to {formatDate(ds.end, freq)}
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-3">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Model</TableHead>
                  <TableHead className="text-right">Mean MASE</TableHead>
                  <TableHead className="text-right">Median</TableHead>
                  <TableHead className="text-right">Best on</TableHead>
                  <TableHead className="text-right">Beats baseline</TableHead>
                  <TableHead className="text-right">Slowest fit</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {models.map((m) => {
                  const s = summary[m];
                  const isBest = s.mean_mase === bestMean;
                  return (
                    <TableRow key={m}>
                      <TableCell>
                        <span className="flex items-center gap-2 whitespace-nowrap font-medium">
                          {MODEL_BY_NAME[m]?.label ?? m}
                          {MODEL_BY_NAME[m]?.baseline && <Badge>Baseline</Badge>}
                          {isBest && (
                            <Badge variant="success">
                              <Trophy /> Lowest
                            </Badge>
                          )}
                        </span>
                      </TableCell>
                      <TableCell className={cn("text-right tabular", isBest && "font-semibold")}>{formatNumber(s.mean_mase, 3)}</TableCell>
                      <TableCell className="text-right tabular">{formatNumber(s.median_mase, 3)}</TableCell>
                      <TableCell className="text-right tabular">
                        {s.best_model_count} / {s.products_evaluated}
                      </TableCell>
                      <TableCell className="text-right tabular">
                        {s.beats_seasonal_naive == null ? "–" : `${s.beats_seasonal_naive} / ${s.products_evaluated}`}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap tabular">
                        {bench.max_fit_seconds[m] != null ? `${formatNumber(bench.max_fit_seconds[m], 2)} s` : "–"}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <p className="mt-3 text-xs text-subtle-foreground">
              "Slowest fit" is the longest single model fit across all frequencies in the benchmark run.
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>MASE by category</CardTitle>
          <CardDescription>Each cell is the mean backtest MASE for one model on one category.</CardDescription>
        </CardHeader>
        <CardContent className="pt-3">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Category</TableHead>
                {models.map((m) => (
                  <TableHead key={m} className="text-right">
                    {MODEL_BY_NAME[m]?.label ?? m}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {CATEGORY_CODES.map((p) => {
                const row = analysis.grid[freq][p];
                if (!row) return null;
                const naive = row[BASELINE]?.mase;
                const best = analysis.best[freq][p];
                return (
                  <TableRow key={p}>
                    <TableCell className="whitespace-nowrap">
                      <span className="font-medium">{p}</span>
                      <span className="ml-2 hidden text-muted-foreground md:inline">{CATEGORY_BY_CODE[p].name}</span>
                    </TableCell>
                    {models.map((m) => {
                      const c = row[m];
                      const isBest = best === m;
                      const lost = m !== BASELINE && c?.mase != null && naive != null && c.mase >= naive;
                      return (
                        <TableCell key={m} className="text-right">
                          {c?.mase == null ? (
                            <UITooltip>
                              <TooltipTrigger className="text-xs text-destructive-foreground">{c?.status ?? "n/a"}</TooltipTrigger>
                              <TooltipContent>{c?.error ?? "No result."}</TooltipContent>
                            </UITooltip>
                          ) : (
                            <span
                              className={cn(
                                "inline-flex items-center justify-end gap-1 rounded-md px-1.5 py-0.5 tabular",
                                isBest && "bg-success-subtle font-semibold text-success-foreground",
                                lost && "bg-destructive-subtle text-destructive-foreground",
                              )}
                            >
                              {isBest && <Trophy className="size-3" aria-label="Best" />}
                              {lost && <ArrowDownRight className="size-3" aria-label="Worse than baseline" />}
                              {formatNumber(c.mase, 3)}
                            </span>
                          )}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-md bg-success-subtle px-1.5 py-0.5 text-success-foreground">
                <Trophy className="size-3" /> 0.00
              </span>
              Best model for the category
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-md bg-destructive-subtle px-1.5 py-0.5 text-destructive-foreground">
                <ArrowDownRight className="size-3" /> 0.00
              </span>
              No better than seasonal naive
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function MethodCard({ bench, freqs }: { bench: BenchmarkResponse; freqs: Frequency[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>How this was measured</CardTitle>
        <CardDescription>
          Generated {formatDate(bench.generated_at.slice(0, 10), "daily")} in {formatNumber(bench.total_seconds, 0)} seconds.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 pt-4 text-[13px] leading-6 md:grid-cols-2 [&>*]:min-w-0">
        <dl className="space-y-3">
          {Object.entries(bench.method).map(([k, v]) => (
            <div key={k}>
              <dt className="font-medium">{cap(k.replace(/_/g, " "))}</dt>
              <dd className="break-words text-muted-foreground">{v}</dd>
            </div>
          ))}
        </dl>
        <div className="space-y-4">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Data</TableHead>
                <TableHead className="text-right">Observations</TableHead>
                <TableHead className="text-right">Season</TableHead>
                <TableHead className="text-right">Horizon</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {freqs.map((f) => {
                const d = bench.datasets[f];
                return (
                  <TableRow key={f}>
                    <TableCell>
                      {cap(f)} <span className="text-muted-foreground">({d.file})</span>
                    </TableCell>
                    <TableCell className="text-right tabular">{d.n_observations.toLocaleString()}</TableCell>
                    <TableCell className="text-right tabular">{d.season_length}</TableCell>
                    <TableCell className="text-right tabular">{d.horizon}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <p className="text-xs text-muted-foreground">
            Environment: {Object.entries(bench.environment).map(([k, v]) => `${k} ${v}`).join(", ")}.
          </p>
          <p className="flex gap-2 rounded-xl bg-secondary p-3 text-xs text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0" />
            The LSTM only supports hourly data, which is not part of this benchmark. Its held-out test results are in the Hourly (LSTM)
            section above. You can run it on an hourly upload from the Forecast page.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function Stat({ label, value, children }: { label: string; value: string; children: React.ReactNode }) {
  return (
    <Card className="p-5">
      <p className="text-[13px] font-medium text-muted-foreground">{label}</p>
      <p className="mt-2 text-[28px] font-semibold tracking-tight tabular">{value}</p>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">{children}</p>
    </Card>
  );
}

function ModelsSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-28 rounded-2xl" />
        ))}
      </div>
      <Skeleton className="h-48 rounded-2xl" />
      <Skeleton className="h-96 rounded-2xl" />
    </div>
  );
}
