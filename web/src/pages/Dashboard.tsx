import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight, Calendar, Filter, LineChart, Minus, RotateCcw } from "lucide-react";
import { Page, PageHeader } from "@/components/PageHeader";
import { ErrorState } from "@/components/States";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DonutChart } from "@/components/charts/DonutChart";
import { Heatmap } from "@/components/charts/Heatmap";
import { StackedAreaChart } from "@/components/charts/StackedAreaChart";
import { Swatch } from "@/components/charts/ChartTooltip";
import { api, CATEGORY_CODES, type Category, type DatasetInfo, type Frequency, type SeriesResponse } from "@/lib/api";
import { CATEGORIES, CATEGORY_BY_CODE, FREQ_ORDER } from "@/lib/catalog";
import { useDataset } from "@/lib/dataset";
import { formatDate, isoDay, parseApiDate } from "@/lib/dates";
import { formatFull, formatPct, formatUnits } from "@/lib/format";
import { computeHeatmap, computeKpis } from "@/lib/stats";
import { cn } from "@/lib/utils";

const DEFAULT_AGG: Record<Frequency, Frequency> = { hourly: "daily", daily: "weekly", weekly: "weekly", monthly: "monthly" };
const FREQ_LABEL: Record<Frequency, string> = { hourly: "Hourly", daily: "Daily", weekly: "Weekly", monthly: "Monthly" };

interface Preset {
  id: string;
  label: string;
  days?: number;
  months?: number;
}
const PRESETS: Preset[] = [
  { id: "all", label: "All time" },
  { id: "2y", label: "Last 2 years", months: 24 },
  { id: "12m", label: "Last 12 months", months: 12 },
  { id: "6m", label: "Last 6 months", months: 6 },
  { id: "90d", label: "Last 90 days", days: 90 },
  { id: "30d", label: "Last 30 days", days: 30 },
  { id: "custom", label: "Custom range" },
];

function presetsFor(freq: Frequency) {
  return PRESETS.filter((p) => {
    if (freq === "monthly") return !p.days && p.id !== "6m";
    if (freq === "weekly") return !p.days;
    return true;
  });
}

function toIso(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function presetRange(p: Preset, ds: DatasetInfo): { start?: string; end?: string } {
  if (p.id === "all" || p.id === "custom") return {};
  const end = parseApiDate(ds.end);
  const start = new Date(end);
  if (p.months) start.setMonth(start.getMonth() - p.months);
  if (p.days) start.setDate(start.getDate() - p.days);
  start.setDate(start.getDate() + 1);
  return { start: toIso(start), end: isoDay(ds.end) };
}

export default function Dashboard() {
  const { active, isLoading, error } = useDataset();
  if (error) {
    return (
      <Page>
        <ErrorState error={error} title="Could not load datasets" />
      </Page>
    );
  }
  if (isLoading || !active) return <DashboardSkeleton />;
  // Remount on dataset change so filters reset to that dataset's range.
  return <DashboardView key={active.dataset_id} dataset={active} />;
}

function DashboardView({ dataset }: { dataset: DatasetInfo }) {
  const { handleMissing } = useDataset();
  const freq = dataset.frequency;
  const [presetId, setPresetId] = useState("all");
  const [custom, setCustom] = useState({ start: isoDay(dataset.start), end: isoDay(dataset.end) });
  const [cats, setCats] = useState<Category[]>([...CATEGORY_CODES]);
  const [agg, setAgg] = useState<Frequency>(DEFAULT_AGG[freq]);
  const [view, setView] = useState<"chart" | "table">("chart");

  const preset = PRESETS.find((p) => p.id === presetId)!;
  const range = presetId === "custom" ? custom : presetRange(preset, dataset);
  const rangeInvalid = presetId === "custom" && custom.start > custom.end;

  const base = useQuery({
    queryKey: ["series", dataset.dataset_id, range.start, range.end],
    queryFn: () => api.series(dataset.dataset_id, { start: range.start, end: range.end }),
    enabled: !rangeInvalid,
    placeholderData: keepPreviousData,
  });
  const aggregated = useQuery({
    queryKey: ["series", dataset.dataset_id, range.start, range.end, agg],
    queryFn: () => api.series(dataset.dataset_id, { start: range.start, end: range.end, agg }),
    enabled: !rangeInvalid && agg !== freq,
    placeholderData: keepPreviousData,
  });
  const chartSeries = agg === freq ? base.data : aggregated.data;
  const queryError = base.error ?? (agg !== freq ? aggregated.error : null);

  useEffect(() => {
    if (queryError) handleMissing(queryError);
  }, [queryError, handleMissing]);

  const kpis = useMemo(() => (base.data ? computeKpis(base.data, cats, freq) : null), [base.data, cats, freq]);
  const heatmap = useMemo(() => (base.data ? computeHeatmap(base.data, cats, freq) : null), [base.data, cats, freq]);
  const partial = useMemo(() => new Set(chartSeries?.partial_periods ?? []), [chartSeries]);
  const empty = base.data && base.data.dates.length === 0;
  const aggOptions = FREQ_ORDER.filter(
    (f) => FREQ_ORDER.indexOf(f) >= FREQ_ORDER.indexOf(freq) && !(freq === "weekly" && f === "monthly"),
  );
  const isDefault = presetId === "all" && cats.length === CATEGORY_CODES.length;

  const reset = () => {
    setPresetId("all");
    setCats([...CATEGORY_CODES]);
    setCustom({ start: isoDay(dataset.start), end: isoDay(dataset.end) });
  };

  return (
    <Page>
      <PageHeader
        title="Dashboard"
        meta={
          <>
            <Badge variant="accent">{FREQ_LABEL[freq]} data</Badge>
            <Badge variant="neutral">{dataset.source === "sample" ? "Sample" : "Your upload"}</Badge>
          </>
        }
        description={
          <>
            {dataset.name}, {formatDate(dataset.start, freq)} to {formatDate(dataset.end, freq)} ({formatFull(dataset.rows)}{" "}
            rows).
          </>
        }
        actions={
          <Button variant="outline" asChild>
            <Link to="/forecast">
              <LineChart /> Forecast
            </Link>
          </Button>
        }
      />

      {/* Filters: one row above everything they control. */}
      <div className="mb-6 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Select value={presetId} onValueChange={setPresetId}>
          <SelectTrigger className="sm:w-48" aria-label="Date range">
            <span className="flex items-center gap-2">
              <Calendar className="size-3.5 text-muted-foreground" />
              <SelectValue />
            </span>
          </SelectTrigger>
          <SelectContent>
            {presetsFor(freq).map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {presetId === "custom" && (
          <div className="flex items-center gap-2">
            <DateInput
              label="Start date"
              value={custom.start}
              min={isoDay(dataset.start)}
              max={isoDay(dataset.end)}
              onChange={(v) => setCustom((c) => ({ ...c, start: v }))}
            />
            <span className="text-muted-foreground">to</span>
            <DateInput
              label="End date"
              value={custom.end}
              min={isoDay(dataset.start)}
              max={isoDay(dataset.end)}
              onChange={(v) => setCustom((c) => ({ ...c, end: v }))}
            />
          </div>
        )}
        <CategoryFilter value={cats} onChange={setCats} />
        {!isDefault && (
          <Button variant="ghost" size="sm" onClick={reset} className="self-start sm:self-auto">
            <RotateCcw /> Reset
          </Button>
        )}
        {(base.isFetching || aggregated.isFetching) && base.data && (
          <span className="text-xs text-subtle-foreground sm:ml-auto">Updating…</span>
        )}
      </div>

      {rangeInvalid && <ErrorState className="mb-6" title="Invalid date range" error="The start date must be on or before the end date." />}
      {queryError && !rangeInvalid && (
        <ErrorState className="mb-6" title="Could not load sales data" error={queryError} onRetry={() => base.refetch()} />
      )}

      {empty ? (
        <Card>
          <CardContent className="py-14 text-center text-sm text-muted-foreground">
            No data in the selected date range. Pick a wider range.
          </CardContent>
        </Card>
      ) : (
        <div className={cn("flex flex-col gap-4 transition-opacity duration-200", base.isPlaceholderData && "opacity-60")}>
          <KpiRow kpis={kpis} freq={freq} />

          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
                <div>
                  <CardTitle>Units by category</CardTitle>
                  <CardDescription>
                    Stacked {FREQ_LABEL[agg].toLowerCase()} totals
                    {partial.size > 0 &&
                      `, ${partial.size} partially covered ${partial.size === 1 ? "period" : "periods"} hidden`}
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {aggOptions.length > 1 && (
                    <Tabs value={agg} onValueChange={(v) => setAgg(v as Frequency)}>
                      <TabsList>
                        {aggOptions.map((f) => (
                          <TabsTrigger key={f} value={f}>
                            {FREQ_LABEL[f]}
                          </TabsTrigger>
                        ))}
                      </TabsList>
                    </Tabs>
                  )}
                  <Tabs value={view} onValueChange={(v) => setView(v as "chart" | "table")}>
                    <TabsList>
                      <TabsTrigger value="chart">Chart</TabsTrigger>
                      <TabsTrigger value="table">Table</TabsTrigger>
                    </TabsList>
                  </Tabs>
                </div>
              </CardHeader>
              <CardContent className="pt-4">
                <div className="mb-3 flex flex-wrap gap-x-3.5 gap-y-1">
                  {cats.map((c) => (
                    <span key={c} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Swatch color={CATEGORY_BY_CODE[c].color} /> {c}
                    </span>
                  ))}
                </div>
                {!chartSeries ? (
                  <Skeleton className="h-[320px]" />
                ) : view === "chart" ? (
                  <StackedAreaChart series={chartSeries} categories={cats} exclude={partial} />
                ) : (
                  <SeriesTable series={chartSeries} categories={cats} partial={partial} />
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Category share</CardTitle>
                <CardDescription>Share of units in the selected range</CardDescription>
              </CardHeader>
              <CardContent>
                {kpis ? <DonutChart data={kpis.shares} total={kpis.totalUnits} /> : <Skeleton className="mx-auto size-44 rounded-full" />}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>{heatmap?.title ?? "Seasonality"}</CardTitle>
              <CardDescription>
                {heatmap?.description ?? "Average units by period."} Selected categories combined.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {heatmap ? <Heatmap data={heatmap} unit="units" /> : <Skeleton className="h-64" />}
            </CardContent>
          </Card>
        </div>
      )}
    </Page>
  );
}

function DateInput({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: string;
  min: string;
  max: string;
  onChange: (v: string) => void;
}) {
  return (
    <input
      type="date"
      aria-label={label}
      value={value}
      min={min}
      max={max}
      onChange={(e) => e.target.value && onChange(e.target.value)}
      className="h-9 min-w-0 flex-1 rounded-xl border border-input bg-card px-3 text-sm shadow-micro focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-none"
    />
  );
}

function CategoryFilter({ value, onChange }: { value: Category[]; onChange: (v: Category[]) => void }) {
  const all = value.length === CATEGORY_CODES.length;
  const toggle = (c: Category) => {
    if (value.includes(c)) {
      if (value.length > 1) onChange(value.filter((v) => v !== c));
    } else onChange(CATEGORY_CODES.filter((x) => x === c || value.includes(x)));
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" className="justify-start font-normal sm:w-auto">
          <Filter className="text-muted-foreground" />
          {all ? "All categories" : value.length === 1 ? value[0] : `${value.length} categories`}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-2">
        <div className="flex items-center justify-between px-2 pt-1 pb-2">
          <span className="text-xs font-medium text-subtle-foreground">ATC categories</span>
          <button
            className="text-xs font-medium text-primary hover:underline disabled:opacity-40 disabled:no-underline"
            onClick={() => onChange([...CATEGORY_CODES])}
            disabled={all}
          >
            Select all
          </button>
        </div>
        <ul>
          {CATEGORIES.map((c) => {
            const checked = value.includes(c.code);
            const locked = checked && value.length === 1;
            return (
              <li key={c.code}>
                <label
                  className={cn(
                    "flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-accent",
                    locked && "cursor-not-allowed",
                  )}
                >
                  <Checkbox checked={checked} onCheckedChange={() => toggle(c.code)} disabled={locked} />
                  <Swatch color={c.color} />
                  <span className="font-medium">{c.code}</span>
                  <span className="truncate text-muted-foreground">{c.name}</span>
                </label>
              </li>
            );
          })}
        </ul>
        <p className="px-2 pt-2 text-[11px] text-subtle-foreground">At least one category stays selected.</p>
      </PopoverContent>
    </Popover>
  );
}

function KpiRow({ kpis, freq }: { kpis: ReturnType<typeof computeKpis> | null; freq: Frequency }) {
  if (!kpis) {
    return (
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Card key={i} className="p-5">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="mt-3 h-8 w-28" />
            <Skeleton className="mt-3 h-4 w-32" />
          </Card>
        ))}
      </div>
    );
  }
  const g = kpis.growth;
  const pct = g.ok ? g.pct : null;
  const dir = pct === null ? 0 : pct > 0 ? 1 : pct < 0 ? -1 : 0;
  const GrowthIcon = dir > 0 ? ArrowUpRight : dir < 0 ? ArrowDownRight : Minus;
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <Kpi label="Total units" value={formatUnits(kpis.totalUnits)} title={formatFull(kpis.totalUnits, 1)}>
        across {formatFull(kpis.periods)} {kpis.periods === 1 ? "period" : "periods"}
      </Kpi>
      <Kpi
        label="Growth"
        value={
          g.ok && pct !== null ? (
            <span className="flex items-center gap-1">
              <GrowthIcon
                className={cn(
                  "size-6",
                  dir > 0 && "text-success-foreground",
                  dir < 0 && "text-destructive-foreground",
                  dir === 0 && "text-muted-foreground",
                )}
                aria-label={dir > 0 ? "Up" : dir < 0 ? "Down" : "Flat"}
              />
              {formatPct(pct, 1, true)}
            </span>
          ) : (
            "–"
          )
        }
      >
        {g.ok ? (
          <Tooltip>
            <TooltipTrigger className="cursor-help text-left underline decoration-dotted underline-offset-4">{g.label}</TooltipTrigger>
            <TooltipContent>
              {formatDate(g.currentStart, freq)} to {formatDate(g.currentEnd, freq)}: {formatFull(g.current)} units. Previous{" "}
              {formatDate(g.previousStart, freq)} to {formatDate(g.previousEnd, freq)}: {formatFull(g.previous)} units.
            </TooltipContent>
          </Tooltip>
        ) : (
          g.reason
        )}
      </Kpi>
      <Kpi
        label="Top category"
        value={
          kpis.top ? (
            <span className="flex items-center gap-2">
              <span className="size-2.5 rounded-[3px]" style={{ background: CATEGORY_BY_CODE[kpis.top.category].color }} />
              {kpis.top.category}
            </span>
          ) : (
            "–"
          )
        }
      >
        {kpis.top ? `${formatPct(kpis.top.share * 100)} of units, ${CATEGORY_BY_CODE[kpis.top.category].name.toLowerCase()}` : "No units"}
      </Kpi>
      <Kpi label="Average per period" value={formatUnits(kpis.average.value)} title={formatFull(kpis.average.value, 2)}>
        units {kpis.average.label.toLowerCase()}
      </Kpi>
    </div>
  );
}

function Kpi({ label, value, children, title }: { label: string; value: React.ReactNode; children: React.ReactNode; title?: string }) {
  return (
    <Card className="p-4 sm:p-5">
      <p className="text-[13px] font-medium text-muted-foreground">{label}</p>
      <p className="mt-2 text-2xl font-semibold tracking-tight sm:text-[28px]" title={title}>
        {value}
      </p>
      <div className="mt-1.5 text-xs leading-5 text-muted-foreground">{children}</div>
    </Card>
  );
}

function SeriesTable({ series, categories, partial }: { series: SeriesResponse; categories: Category[]; partial: Set<string> }) {
  const rows = series.dates
    .map((d, i) => ({ d, i }))
    .filter((r) => !partial.has(r.d))
    .reverse();
  return (
    <div className="max-h-[320px] overflow-auto rounded-lg">
      <Table>
        <TableHeader className="sticky top-0 bg-card">
          <TableRow className="hover:bg-transparent">
            <TableHead>Period</TableHead>
            {categories.map((c) => (
              <TableHead key={c} className="text-right">
                {c}
              </TableHead>
            ))}
            <TableHead className="text-right">Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ d, i }) => (
            <TableRow key={d}>
              <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(d, series.frequency)}</TableCell>
              {categories.map((c) => (
                <TableCell key={c} className="text-right tabular">
                  {formatFull(series.series[c][i], 1)}
                </TableCell>
              ))}
              <TableCell className="text-right font-medium tabular">
                {formatFull(categories.reduce((s, c) => s + series.series[c][i], 0), 1)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <Page>
      <Skeleton className="mb-3 h-5 w-32" />
      <Skeleton className="mb-2 h-8 w-48" />
      <Skeleton className="mb-8 h-5 w-96 max-w-full" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-28 rounded-2xl" />
        ))}
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-96 rounded-2xl lg:col-span-2" />
        <Skeleton className="h-96 rounded-2xl" />
      </div>
    </Page>
  );
}
