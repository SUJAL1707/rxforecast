/**
 * Dashboard figures computed in the browser from the real /series response, so they follow the
 * date-range and category filters. Definitions match /api/app/analytics.py.
 */
import type { Category, Frequency, SeriesResponse } from "./api";
import { parseApiDate } from "./dates";
import { PERIOD_NOUN, SEASON_LENGTH } from "./catalog";

export interface Kpis {
  periods: number;
  totalUnits: number;
  growth:
    | { ok: true; label: string; pct: number | null; current: number; previous: number; currentStart: string; currentEnd: string; previousStart: string; previousEnd: string }
    | { ok: false; reason: string };
  top: { category: Category; units: number; share: number } | null;
  shares: { category: Category; units: number; share: number }[];
  average: { value: number; label: string };
}

export function periodTotals(s: SeriesResponse, cats: Category[]): number[] {
  return s.dates.map((_, i) => cats.reduce((sum, c) => sum + (s.series[c]?.[i] ?? 0), 0));
}

export function computeKpis(s: SeriesResponse, cats: Category[], freq: Frequency): Kpis {
  const totals = periodTotals(s, cats);
  const totalUnits = totals.reduce((a, b) => a + b, 0);
  const shares = cats
    .map((c) => {
      const units = (s.series[c] ?? []).reduce((a, b) => a + b, 0);
      return { category: c, units, share: totalUnits ? units / totalUnits : 0 };
    })
    .sort((a, b) => b.units - a.units);

  const n = SEASON_LENGTH[freq];
  const [singular, plural] = PERIOD_NOUN[freq];
  let growth: Kpis["growth"];
  if (totals.length < 2 * n) {
    growth = { ok: false, reason: `Needs at least ${2 * n} ${plural} in the selected range.` };
  } else {
    const L = totals.length;
    const current = totals.slice(L - n).reduce((a, b) => a + b, 0);
    const previous = totals.slice(L - 2 * n, L - n).reduce((a, b) => a + b, 0);
    growth = {
      ok: true,
      label: `Last ${n} vs prior ${n} ${plural}`,
      pct: previous ? ((current - previous) / previous) * 100 : null,
      current,
      previous,
      currentStart: s.dates[L - n],
      currentEnd: s.dates[L - 1],
      previousStart: s.dates[L - 2 * n],
      previousEnd: s.dates[L - n - 1],
    };
  }

  return {
    periods: totals.length,
    totalUnits,
    growth,
    top: shares[0] && totalUnits > 0 ? shares[0] : null,
    shares,
    average: { value: totals.length ? totalUnits / totals.length : 0, label: `Per ${singular}` },
  };
}

export interface Heatmap {
  title: string;
  description: string;
  rows: string[];
  cols: string[];
  /** values[row][col]; null where there is no data. */
  values: (number | null)[][];
  counts: number[][];
  min: number;
  max: number;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function computeHeatmap(s: SeriesResponse, cats: Category[], freq: Frequency): Heatmap | null {
  const totals = periodTotals(s, cats);
  if (!totals.length) return null;
  const dates = s.dates.map(parseApiDate);

  let rowsLabels: string[];
  let rowOf: (d: Date) => number;
  let pointDates = dates;
  let pointValues = totals;
  let title: string;
  let description: string;

  if (freq === "hourly" || freq === "daily") {
    if (freq === "hourly") {
      // Sum hours into calendar days first (days that have data only), like the API does.
      const byDay = new Map<string, { d: Date; v: number }>();
      dates.forEach((d, i) => {
        const k = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
        const e = byDay.get(k);
        if (e) e.v += totals[i];
        else byDay.set(k, { d: new Date(d.getFullYear(), d.getMonth(), d.getDate()), v: totals[i] });
      });
      pointDates = [...byDay.values()].map((e) => e.d);
      pointValues = [...byDay.values()].map((e) => e.v);
    }
    rowsLabels = WEEKDAYS;
    rowOf = (d) => (d.getDay() + 6) % 7;
    title = "Seasonality by weekday and month";
    description = "Average units per day for each weekday in each calendar month.";
  } else {
    const years = [...new Set(dates.map((d) => d.getFullYear()))].sort();
    rowsLabels = years.map(String);
    rowOf = (d) => years.indexOf(d.getFullYear());
    title = "Seasonality by year and month";
    description =
      freq === "weekly"
        ? "Average units per week, grouped by the month of each week's end date."
        : "Units per month.";
  }

  const sums = rowsLabels.map(() => MONTHS.map(() => 0));
  const counts = rowsLabels.map(() => MONTHS.map(() => 0));
  pointDates.forEach((d, i) => {
    const r = rowOf(d);
    const c = d.getMonth();
    sums[r][c] += pointValues[i];
    counts[r][c] += 1;
  });
  const values = sums.map((row, r) => row.map((v, c) => (counts[r][c] ? v / counts[r][c] : null)));
  const flat = values.flat().filter((v): v is number => v !== null);
  return {
    title,
    description,
    rows: rowsLabels,
    cols: MONTHS,
    values,
    counts,
    min: Math.min(...flat),
    max: Math.max(...flat),
  };
}
