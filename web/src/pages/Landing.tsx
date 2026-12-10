import { Fragment, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BarChart3, ChevronRight, LineChart, Scale, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/States";
import { StackedAreaChart } from "@/components/charts/StackedAreaChart";
import { Swatch } from "@/components/charts/ChartTooltip";
import { api, CATEGORY_CODES } from "@/lib/api";
import { APP_NAME, CATEGORIES } from "@/lib/catalog";
import { DEFAULT_DATASET_ID, useDataset } from "@/lib/dataset";
import { parseApiDate } from "@/lib/dates";

const STEPS = [
  { icon: Upload, title: "Upload", body: "Drop in a CSV in the Kaggle format, or start with the built-in sample.", to: "/upload" },
  { icon: BarChart3, title: "Explore", body: "KPIs, category mix and seasonality, filtered by date and category.", to: "/dashboard" },
  { icon: LineChart, title: "Forecast", body: "Project any category forward with 80% prediction intervals.", to: "/forecast" },
  { icon: Scale, title: "Compare models", body: "Backtested errors show which model wins, and when the baseline does.", to: "/models" },
];

export function Landing() {
  const navigate = useNavigate();
  const { setActive, samples } = useDataset();
  const sample = samples.find((d) => d.dataset_id === DEFAULT_DATASET_ID);
  const preview = useQuery({
    queryKey: ["series", DEFAULT_DATASET_ID, "preview-monthly"],
    queryFn: () => api.series(DEFAULT_DATASET_ID, { agg: "monthly" }),
    staleTime: Infinity,
  });
  const partial = useMemo(() => new Set(preview.data?.partial_periods ?? []), [preview.data]);

  const tryIt = () => {
    setActive(DEFAULT_DATASET_ID);
    navigate("/dashboard");
  };

  const years = sample ? `${parseApiDate(sample.start).getFullYear()} to ${parseApiDate(sample.end).getFullYear()}` : null;

  return (
    <div className="animate-in fade-in-0 duration-500">
      <section className="relative overflow-hidden border-b">
        <div className="bg-grid pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_70%_60%_at_50%_0%,black,transparent)] opacity-60" />
        <div className="relative mx-auto max-w-7xl px-4 pt-16 pb-14 sm:px-6 sm:pt-24 lg:px-8">
          <div className="mx-auto max-w-3xl text-center">
            <Badge variant="accent" className="mb-5">
              Pharmacy sales across {CATEGORY_CODES.length} ATC drug categories
            </Badge>
            <h1 className="text-display text-balance">Forecast pharma sales and see which model really wins.</h1>
            <p className="mx-auto mt-5 max-w-2xl text-[17px] leading-7 text-balance text-muted-foreground">
              {APP_NAME} lets you explore real pharmacy sales{years ? ` from ${years}` : ""}, forecast each drug category with SARIMA, ETS, Prophet
              and an LSTM, and check every model against a seasonal-naive baseline on held-out data.
            </p>
            <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
              <Button size="lg" onClick={tryIt}>
                Try with sample data <ArrowRight />
              </Button>
              <Button size="lg" variant="outline" asChild>
                <Link to="/upload">
                  <Upload /> Upload your CSV
                </Link>
              </Button>
            </div>
          </div>

          <Card className="mx-auto mt-14 max-w-5xl overflow-hidden p-0">
            <div className="flex flex-col gap-3 border-b px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-semibold">Monthly units by ATC category</p>
                <p className="text-[13px] text-muted-foreground">
                  Live from the API, built-in daily sample summed to months
                  {partial.size > 0 && ", partial first and last months hidden"}
                </p>
              </div>
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="relative flex size-2">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />
                  <span className="relative inline-flex size-2 rounded-full bg-success" />
                </span>
                Live data
              </span>
            </div>
            <div className="px-2 pt-4 pb-2 sm:px-4">
              {preview.isLoading ? (
                <Skeleton className="mx-2 h-[260px]" />
              ) : preview.error ? (
                <ErrorState className="m-3" error={preview.error} onRetry={() => preview.refetch()} title="Could not load the preview" />
              ) : (
                preview.data && (
                  <StackedAreaChart series={preview.data} categories={[...CATEGORY_CODES]} height={260} exclude={partial} />
                )
              )}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 border-t px-5 py-3">
              {CATEGORIES.map((c) => (
                <span key={c.code} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Swatch color={c.color} />
                  {c.code}
                </span>
              ))}
            </div>
          </Card>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <p className="text-sm font-medium text-primary">How it works</p>
        <h2 className="mt-1 text-section">From a CSV to an honest forecast</h2>
        <ol className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] lg:items-stretch">
          {STEPS.map((s, i) => (
            <Fragment key={s.title}>
              <li>
                <Link
                  to={s.to}
                  className="group flex h-full flex-col rounded-2xl border bg-card p-5 shadow-subtle transition-[border-color,transform] duration-200 hover:-translate-y-0.5 hover:border-primary/40"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex size-9 items-center justify-center rounded-xl bg-primary-subtle text-primary">
                      <s.icon className="size-4" />
                    </span>
                    <span className="text-xs font-medium text-subtle-foreground tabular">Step {i + 1}</span>
                  </div>
                  <p className="mt-4 font-semibold">{s.title}</p>
                  <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{s.body}</p>
                </Link>
              </li>
              {i < STEPS.length - 1 && (
                <li aria-hidden className="hidden items-center text-subtle-foreground lg:flex">
                  <ChevronRight className="size-4" />
                </li>
              )}
            </Fragment>
          ))}
        </ol>
      </section>
    </div>
  );
}
