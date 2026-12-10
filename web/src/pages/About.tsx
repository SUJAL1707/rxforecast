import { ArrowUpRight, Github, Globe } from "lucide-react";
import { Page, PageHeader } from "@/components/PageHeader";
import { Swatch } from "@/components/charts/ChartTooltip";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { APP_NAME, CATEGORIES, LINKS, MODELS } from "@/lib/catalog";

const STACK = [
  { area: "Frontend", items: "React, TypeScript, Vite, Tailwind CSS, shadcn/ui (Radix), Recharts, TanStack Query, React Router" },
  { area: "API", items: "FastAPI, Pydantic, pandas, uvicorn. Built to run in 512 MB on a free tier." },
  { area: "Models", items: "statsmodels (ETS, SARIMA), Prophet, a Keras LSTM exported to ONNX and served with ONNX Runtime" },
  { area: "Hosting", items: "Free tiers: the API sleeps when idle, which is why the first visit may wait for it to wake up" },
];

const METHOD = [
  {
    title: "Data",
    body: "The four Kaggle files (hourly, daily, weekly, monthly) cover the same pharmacy sales for eight ATC categories. Weekly and monthly rows whose period is not fully inside the daily file's date range are dropped so every frequency describes the same sales.",
  },
  {
    title: "Honest evaluation",
    body: "Each model is scored with a rolling-origin backtest: it is fit on the past, forecasts the next horizon, and the window moves forward. Three non-overlapping folds end at the last observation. No fold ever sees the data it is scored on.",
  },
  {
    title: "Metrics",
    body: "MAE and RMSE are in units. sMAPE is a percentage but unstable near zero, so models are ranked by MASE: error divided by the in-sample seasonal naive error. A MASE below 1 means the model beats simply repeating last season.",
  },
  {
    title: "A baseline that has to be beaten",
    body: "Seasonal naive is always shown next to the other models. Where it wins, the app says so instead of hiding it.",
  },
  {
    title: "No made-up numbers",
    body: "Every figure on every page is computed from the data or from real model output served by the API. When a model fails, the error is shown, never replaced with a placeholder.",
  },
];

export default function About() {
  return (
    <Page className="max-w-5xl">
      <PageHeader
        title="About this project"
        description={`${APP_NAME} is a portfolio project that rebuilds a pharma sales forecasting app around one idea: show how good the forecasts really are.`}
        actions={
          <>
            <Button variant="outline" asChild>
              <a href={LINKS.github} target="_blank" rel="noreferrer">
                <Github /> GitHub
              </a>
            </Button>
            <Button asChild>
              <a href={LINKS.portfolio} target="_blank" rel="noreferrer">
                <Globe /> Portfolio
              </a>
            </Button>
          </>
        }
      />

      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Dataset</CardTitle>
          </CardHeader>
          <CardContent className="text-[15px] leading-7 text-muted-foreground">
            <p>
              Sales data comes from{" "}
              <a href={LINKS.kaggle} target="_blank" rel="noreferrer" className="inline-flex items-center font-medium text-primary hover:underline">
                Pharma sales data on Kaggle <ArrowUpRight className="size-3.5" />
              </a>
              , published by Milan Zdravković. It records sales of 57 drugs from a single pharmacy, grouped into eight categories of
              the Anatomical Therapeutic Chemical (ATC) classification, the WHO system that sorts drugs by the organ they act on and
              how they work.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>What the ATC codes mean</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
              {CATEGORIES.map((c) => (
                <div key={c.code} className="flex gap-3">
                  <span className="mt-1.5 flex">
                    <Swatch color={c.color} />
                  </span>
                  <div>
                    <dt className="text-sm">
                      <span className="font-semibold">{c.code}</span> <span className="text-muted-foreground">· {c.name}</span>
                    </dt>
                    <dd className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
                      {c.description} Examples: {c.examples}.
                    </dd>
                  </div>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Methodology</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="grid gap-6 sm:grid-cols-2">
              {METHOD.map((m, i) => (
                <li key={m.title} className="flex gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-xs font-semibold text-primary tabular">
                    {i + 1}
                  </span>
                  <div>
                    <p className="text-sm font-semibold">{m.title}</p>
                    <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{m.body}</p>
                  </div>
                </li>
              ))}
            </ol>
            <div className="mt-8 border-t pt-6">
              <p className="mb-3 text-sm font-semibold">Models</p>
              <ul className="grid gap-3 sm:grid-cols-2">
                {MODELS.map((m) => (
                  <li key={m.name} className="text-[13px] leading-5">
                    <span className="font-medium">{m.label}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      ({m.freqs.length === 4 ? "all frequencies" : `${m.freqs.join(", ")} only`}). {m.description}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Tech stack</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="divide-y">
              {STACK.map((s) => (
                <div key={s.area} className="grid gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[8rem_1fr]">
                  <dt className="text-sm font-medium">{s.area}</dt>
                  <dd className="text-[13px] leading-5 text-muted-foreground">{s.items}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      </div>
    </Page>
  );
}
