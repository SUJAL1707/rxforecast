import type { Frequency } from "./api";

/** API timestamps are naive ("2019-10-08T00:00:00" or "2019-10-09"). Parse them as local wall time. */
export function parseApiDate(s: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(s);
  if (!m) return new Date(NaN);
  return new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
}

/** Stable key for joining history and forecast points: "YYYY-MM-DDTHH:mm". */
export function dateKey(s: string): string {
  return s.length >= 16 ? s.slice(0, 16).replace(" ", "T") : `${s.slice(0, 10)}T00:00`;
}

/** "YYYY-MM-DD" for <input type="date"> and API query params. */
export function isoDay(s: string): string {
  return s.slice(0, 10);
}

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", opts);
const F = {
  dayLong: fmt({ month: "short", day: "numeric", year: "numeric" }),
  dayShort: fmt({ month: "short", day: "numeric" }),
  month: fmt({ month: "short", year: "numeric" }),
  hour: fmt({ month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }),
};

export function formatDate(s: string, freq: Frequency): string {
  const d = parseApiDate(s);
  if (freq === "monthly") return F.month.format(d);
  if (freq === "hourly") return F.hour.format(d);
  return F.dayLong.format(d);
}

/** Compact axis tick, chosen by the visible span. */
export function formatTick(s: string, freq: Frequency, spanDays: number): string {
  const d = parseApiDate(s);
  if (freq === "hourly" && spanDays <= 3) return F.hour.format(d);
  if (spanDays > 240 || freq === "monthly") return F.month.format(d);
  return F.dayShort.format(d);
}

export function spanDays(first?: string, last?: string): number {
  if (!first || !last) return 0;
  return (parseApiDate(last).getTime() - parseApiDate(first).getTime()) / 86_400_000;
}
