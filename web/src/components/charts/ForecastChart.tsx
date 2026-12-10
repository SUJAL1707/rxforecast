import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ForecastResponse, ModelName, SeriesResponse } from "@/lib/api";
import { MODEL_BY_NAME } from "@/lib/catalog";
import { dateKey, formatDate, formatTick, parseApiDate, spanDays } from "@/lib/dates";
import { axisTick, formatFull } from "@/lib/format";
import { TooltipCard, type TooltipRow } from "./ChartTooltip";

interface Props {
  history: SeriesResponse;
  forecast: ForecastResponse;
  visible: ModelName[];
  showIntervals: boolean;
  historyPoints: number;
  height?: number;
}

type Row = Record<string, number | [number, number] | string | null>;

export function ForecastChart({ history, forecast, visible, showIntervals, historyPoints, height = 380 }: Props) {
  const cat = forecast.category;
  const freq = forecast.frequency;
  const ok = forecast.models.filter((m) => m.status === "ok" && m.forecast && visible.includes(m.model));

  const byKey = new Map<string, Row>();
  const values = history.series[cat] ?? [];
  const start = Math.max(0, history.dates.length - historyPoints);
  for (let i = start; i < history.dates.length; i++) {
    byKey.set(dateKey(history.dates[i]), { date: history.dates[i], history: values[i] });
  }
  // Join each forecast line to the last observation so lines start where history ends.
  const lastKey = dateKey(forecast.last_observation);
  const anchor = byKey.get(lastKey);
  for (const m of ok) {
    const f = m.forecast!;
    if (anchor && typeof anchor.history === "number") {
      anchor[m.model] = anchor.history;
      if (showIntervals) anchor[`${m.model}_band`] = [anchor.history, anchor.history];
    }
    f.dates.forEach((d, i) => {
      const k = dateKey(d);
      const row = byKey.get(k) ?? { date: d };
      row[m.model] = f.forecast[i];
      if (showIntervals) row[`${m.model}_band`] = [f.lower_80[i], f.upper_80[i]];
      byKey.set(k, row);
    });
  }
  const rows = [...byKey.entries()]
    .sort((a, b) => parseApiDate(a[0]).getTime() - parseApiDate(b[0]).getTime())
    .map(([, r]) => r);
  const span = spanDays(rows[0]?.date as string, rows[rows.length - 1]?.date as string);
  const best = forecast.best_model;

  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={rows} margin={{ top: 12, right: 8, bottom: 0, left: 4 }}>
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
        <XAxis
          dataKey="date"
          tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
          tickLine={false}
          axisLine={{ stroke: "var(--chart-grid)" }}
          minTickGap={36}
          tickFormatter={(v: string) => formatTick(v, freq, span)}
        />
        <YAxis tick={{ fill: "var(--chart-axis)", fontSize: 11 }} tickLine={false} axisLine={false} width={44} tickFormatter={axisTick} />
        <ReferenceLine
          x={anchor ? (anchor.date as string) : undefined}
          stroke="var(--chart-axis)"
          strokeDasharray="3 3"
          label={{ value: "Forecast", position: "insideTopRight", fill: "var(--chart-axis)", fontSize: 11, dy: -2 }}
        />
        {showIntervals &&
          ok.map((m) => (
            <Area
              key={`${m.model}_band`}
              dataKey={`${m.model}_band`}
              stroke="none"
              fill={MODEL_BY_NAME[m.model].color}
              fillOpacity={m.model === best ? 0.16 : 0.08}
              isAnimationActive={false}
              activeDot={false}
              connectNulls
            />
          ))}
        <Line
          dataKey="history"
          stroke="var(--chart-history)"
          strokeWidth={1.5}
          dot={false}
          activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
          isAnimationActive={false}
        />
        {ok.map((m) => (
          <Line
            key={m.model}
            dataKey={m.model}
            stroke={MODEL_BY_NAME[m.model].color}
            strokeWidth={m.model === best ? 2.5 : 2}
            strokeDasharray={MODEL_BY_NAME[m.model].baseline ? "5 4" : undefined}
            dot={false}
            activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
            animationDuration={500}
            connectNulls
          />
        ))}
        <Tooltip
          cursor={{ stroke: "var(--chart-axis)", strokeWidth: 1 }}
          content={({ active, payload, label }) => {
            if (!active || !payload?.length) return null;
            const row = payload[0].payload as Row;
            const out: TooltipRow[] = [];
            if (typeof row.history === "number")
              out.push({ key: "h", label: "Actual", color: "var(--chart-history)", value: formatFull(row.history, 1), dashed: true });
            const isAnchor = row === anchor;
            if (!isAnchor)
              for (const m of ok) {
                const v = row[m.model];
                if (typeof v !== "number") continue;
                const band = row[`${m.model}_band`] as [number, number] | undefined;
                out.push({
                  key: m.model,
                  label: MODEL_BY_NAME[m.model].label + (m.model === best ? " (best)" : ""),
                  color: MODEL_BY_NAME[m.model].color,
                  emphasis: m.model === best,
                  dashed: true,
                  value: (
                    <>
                      {formatFull(v, 1)}
                      {band && (
                        <span className="ml-1 font-normal text-subtle-foreground">
                          [{formatFull(band[0], 0)}–{formatFull(band[1], 0)}]
                        </span>
                      )}
                    </>
                  ),
                });
              }
            if (!out.length) return null;
            return (
              <TooltipCard
                title={formatDate(String(label), freq)}
                rows={out}
                footer={!isAnchor && out.length > 1 && showIntervals ? "Brackets: 80% prediction interval" : undefined}
              />
            );
          }}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}
