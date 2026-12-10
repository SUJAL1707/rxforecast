import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, Info, Trophy } from "lucide-react";
import { ErrorState } from "@/components/States";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, CATEGORY_CODES, type Category, type LstmBenchmarkResponse, type LstmMetricRow } from "@/lib/api";
import { CATEGORY_BY_CODE } from "@/lib/catalog";
import { formatDate } from "@/lib/dates";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

const METRICS = [
  { key: "mae", label: "MAE", digits: 3 },
  { key: "rmse", label: "RMSE", digits: 3 },
  { key: "smape", label: "sMAPE", digits: 1 },
] as const;
type MetricKey = (typeof METRICS)[number]["key"];
type Eval = "24h" | "1h";

interface Pair {
  product: Category;
  lstm: LstmMetricRow;
  naive: LstmMetricRow;
}

function pairs(rows: LstmMetricRow[]): Pair[] {
  const out: Pair[] = [];
  for (const p of CATEGORY_CODES) {
    const lstm = rows.find((r) => r.product === p && r.model === "LSTM");
    const naive = rows.find((r) => r.product === p && r.model === "SeasonalNaive168");
    if (lstm && naive) out.push({ product: p, lstm, naive });
  }
  return out;
}

/** Hourly LSTM vs the same-hour-last-week baseline on the held-out test period (GET /benchmark/lstm). */
export function LstmSection() {
  const q = useQuery({ queryKey: ["benchmark-lstm"], queryFn: api.lstmBenchmark, staleTime: Infinity });

  return (
    <section className="mt-4 flex flex-col gap-4" aria-labelledby="lstm-heading">
      <div>
        <h2 id="lstm-heading" className="text-lg font-semibold tracking-tight">
          Hourly (LSTM)
        </h2>
        <p className="mt-1 max-w-3xl text-[13px] leading-6 text-muted-foreground">
          The LSTM only runs on hourly data, so it is scored separately: trained on the start of the hourly file, tuned on a
          validation period, and tested once on the final period it never saw. The baseline repeats the value from the same hour
          one week earlier.
        </p>
      </div>
      {q.error ? (
        <ErrorState error={q.error} title="Could not load the LSTM results" onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : (
        <LstmResults data={q.data} />
      )}
    </section>
  );
}

function LstmResults({ data }: { data: LstmBenchmarkResponse }) {
  const [mode, setMode] = useState<Eval>("24h");
  const rec = data.test_24h_recursive;
  const rows = useMemo(() => pairs(mode === "24h" ? rec.rows : data.test_one_step), [mode, rec.rows, data.test_one_step]);
  const wins = (k: MetricKey) => rows.filter((r) => r.lstm[k] < r.naive[k]).length;
  const test = data.splits.test;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-3">
        {METRICS.map((m) => {
          const w = wins(m.key);
          return (
            <Card key={m.key} className="p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[13px] font-medium text-muted-foreground">LSTM beats baseline on {m.label}</p>
                <Badge variant={w === rows.length ? "success" : w === 0 ? "destructive" : "warning"}>
                  {w === rows.length ? "All" : w === 0 ? "None" : "Mixed"}
                </Badge>
              </div>
              <p className="mt-2 text-[28px] font-semibold tracking-tight tabular">
                {w} / {rows.length}
              </p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">categories with a lower test-set {m.label}</p>
            </Card>
          );
        })}
      </div>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle>Test-set errors by category</CardTitle>
            <CardDescription>
              {test.hours.toLocaleString()} hours from {formatDate(test.start, "daily")} to {formatDate(test.end, "daily")}. Lower is
              better.
            </CardDescription>
          </div>
          <Tabs value={mode} onValueChange={(v) => setMode(v as Eval)}>
            <TabsList>
              <TabsTrigger value="24h">{rec.horizon} h ahead</TabsTrigger>
              <TabsTrigger value="1h">1 h ahead</TabsTrigger>
            </TabsList>
          </Tabs>
        </CardHeader>
        <CardContent className="pt-3">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead rowSpan={2}>Category</TableHead>
                {METRICS.map((m) => (
                  <TableHead key={m.key} colSpan={2} className="text-center">
                    {m.label}
                  </TableHead>
                ))}
              </TableRow>
              <TableRow className="hover:bg-transparent">
                {METRICS.map((m) => (
                  <MetricSubHeads key={m.key} />
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.product}>
                  <TableCell className="whitespace-nowrap">
                    <span className="font-medium">{r.product}</span>
                    <span className="ml-2 hidden text-muted-foreground lg:inline">{CATEGORY_BY_CODE[r.product].name}</span>
                  </TableCell>
                  {METRICS.map((m) => {
                    const lost = r.lstm[m.key] >= r.naive[m.key];
                    return [
                      <TableCell key={`${m.key}-l`} className="text-right">
                        <span
                          className={cn(
                            "inline-flex items-center justify-end gap-1 rounded-md px-1.5 py-0.5 tabular",
                            lost ? "bg-destructive-subtle text-destructive-foreground" : "bg-success-subtle font-semibold text-success-foreground",
                          )}
                        >
                          {lost ? <ArrowDownRight className="size-3" aria-label="Worse than baseline" /> : <Trophy className="size-3" aria-label="Better than baseline" />}
                          {formatNumber(r.lstm[m.key], m.digits)}
                        </span>
                      </TableCell>,
                      <TableCell key={`${m.key}-n`} className="text-right tabular text-muted-foreground">
                        {formatNumber(r.naive[m.key], m.digits)}
                      </TableCell>,
                    ];
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="mt-3 text-xs text-subtle-foreground">
            {mode === "24h"
              ? `Each of ${rec.origins} test origins forecasts the next ${rec.horizon} hours, feeding the LSTM's own predictions back in. This is how the Forecast page runs it.`
              : "Each hour is forecast from the true values of the previous week, so errors never compound."}{" "}
            Negative forecasts are {data.negative_forecasts}.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Reading these results</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-6 pt-4 text-[13px] leading-6 md:grid-cols-2 [&>*]:min-w-0">
          <Reading rows={rows} />
          <dl className="space-y-3">
            <Item label="Architecture">{data.model.architecture}</Item>
            <Item label="Input window">
              {data.model.seq_len} hours{data.model.seq_len % 168 === 0 ? ` (${data.model.seq_len / 168} week${data.model.seq_len === 168 ? "" : "s"})` : ""}
            </Item>
            <Item label="Parameters">{data.model.parameters.toLocaleString()}</Item>
            <Item label="Training">
              Best of {data.model.epochs_run} epochs at epoch {data.model.best_epoch}, chosen on validation loss
            </Item>
            <Item label="Splits">
              {(["train", "val", "test"] as const)
                .map((s) => `${s} ${data.splits[s].hours.toLocaleString()} h`)
                .join(" · ")}
            </Item>
            <Item label="Baseline">{data.baseline}</Item>
          </dl>
          <p className="flex gap-2 rounded-xl bg-secondary p-3 text-xs text-muted-foreground md:col-span-2">
            <Info className="mt-0.5 size-3.5 shrink-0" />
            Generated {formatDate(data.generated_at.slice(0, 10), "daily")} by notebooks/lstm_train.ipynb from {data.data}. The model
            served by the API is the exported ONNX file from that same run.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

/** Plain-language reading of the table. Every count is computed from the rows shown. */
function Reading({ rows }: { rows: Pair[] }) {
  const n = rows.length;
  const won = (k: MetricKey) => rows.filter((r) => r.lstm[k] < r.naive[k]);
  const smapeLost = n - won("smape").length;
  const maeWon = won("mae").length;
  const rmseWon = won("rmse").length;
  const maeLost = rows.filter((r) => r.lstm.mae >= r.naive.mae).map((r) => r.product);
  const count = (k: number) => (k === n ? `all ${n}` : `${k} of ${n}`);

  return (
    <div className="space-y-3 text-muted-foreground">
      {smapeLost > 0 && (
        <p>
          <span className="font-medium text-foreground">
            The LSTM loses on sMAPE in {count(smapeLost)} categories.
          </span>{" "}
          Most hours in this pharmacy sell nothing. When the true value is zero, sMAPE gives a forecast of exactly zero a perfect
          score and any positive forecast the worst possible score (200), however small it is. The baseline copies last week's
          value, which is often exactly zero. The LSTM predicts small fractional amounts, so sMAPE punishes it on almost every
          empty hour.
        </p>
      )}
      <p>
        MAE and RMSE measure errors in units sold. The LSTM has the lower MAE in {count(maeWon)} categories and the lower RMSE in{" "}
        {count(rmseWon)}.
        {rmseWon > maeWon && " Its RMSE lead is the wider one, which means it mostly avoids the baseline's large misses."}
        {maeLost.length > 0 && ` Its MAE is no better than the baseline on ${maeLost.join(", ")}.`}
      </p>
      <p>
        Treat this as a modest gain on typical error, not a clear win: with so many zero hours, neither model predicts individual
        hours well.
      </p>
    </div>
  );
}

function MetricSubHeads() {
  return (
    <>
      <TableHead className="text-right">LSTM</TableHead>
      <TableHead className="text-right">Naive</TableHead>
    </>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="font-medium">{label}</dt>
      <dd className="break-words text-muted-foreground">{children}</dd>
    </div>
  );
}
