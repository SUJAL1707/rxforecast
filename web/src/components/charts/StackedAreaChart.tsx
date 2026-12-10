import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Category, Frequency, SeriesResponse } from "@/lib/api";
import { CATEGORY_BY_CODE } from "@/lib/catalog";
import { formatDate, formatTick, spanDays } from "@/lib/dates";
import { axisTick, formatFull } from "@/lib/format";
import { TooltipCard } from "./ChartTooltip";

interface Props {
  series: SeriesResponse;
  categories: Category[];
  height?: number;
  compact?: boolean;
  /** Dates (API strings) to leave out, e.g. partially covered aggregate periods. */
  exclude?: Set<string>;
}

export function StackedAreaChart({ series, categories, height = 320, compact, exclude }: Props) {
  const freq: Frequency = series.frequency;
  const rows = series.dates
    .map((d, i) => {
      const row: Record<string, number | string> = { date: d };
      for (const c of categories) row[c] = series.series[c]?.[i] ?? 0;
      return row;
    })
    .filter((r) => !exclude?.has(r.date as string));
  const span = spanDays(rows[0]?.date as string, rows[rows.length - 1]?.date as string);
  const animate = rows.length < 800;
  // Stack largest at the bottom for a calmer silhouette; colors stay tied to the category.
  const order = [...categories].reverse();

  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={rows} margin={{ top: 8, right: 4, bottom: 0, left: compact ? 0 : 4 }}>
        {!compact && <CartesianGrid vertical={false} stroke="var(--chart-grid)" />}
        <XAxis
          dataKey="date"
          {...axisProps(compact)}
          minTickGap={compact ? 48 : 32}
          tickFormatter={(v: string) => formatTick(v, freq, span)}
        />
        <YAxis {...axisProps(compact)} width={compact ? 0 : 44} hide={compact} tickFormatter={axisTick} />
        <Tooltip
          cursor={{ stroke: "var(--chart-axis)", strokeWidth: 1 }}
          content={({ active, payload, label }) => {
            if (!active || !payload?.length) return null;
            const total = payload.reduce((s, p) => s + Number(p.value ?? 0), 0);
            const ordered = [...payload].reverse();
            return (
              <TooltipCard
                title={formatDate(String(label), freq)}
                rows={ordered.map((p) => ({
                  key: String(p.dataKey),
                  label: String(p.dataKey),
                  color: CATEGORY_BY_CODE[p.dataKey as Category].color,
                  value: formatFull(Number(p.value), 0),
                }))}
                footer={
                  <span className="flex justify-between">
                    <span>Total</span>
                    <span className="font-medium text-foreground tabular">{formatFull(total, 0)}</span>
                  </span>
                }
              />
            );
          }}
        />
        {order.map((c) => (
          <Area
            key={c}
            type="monotone"
            dataKey={c}
            stackId="1"
            stroke="var(--card)"
            strokeWidth={1}
            fill={CATEGORY_BY_CODE[c].color}
            fillOpacity={0.9}
            isAnimationActive={animate}
            animationDuration={500}
            activeDot={false}
          />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  );
}

function axisProps(compact?: boolean) {
  return {
    tick: { fill: "var(--chart-axis)", fontSize: 11 },
    tickLine: false,
    axisLine: compact ? false : { stroke: "var(--chart-grid)" },
  };
}
