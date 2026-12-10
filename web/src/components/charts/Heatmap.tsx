import { useState } from "react";
import type { Heatmap as HeatmapData } from "@/lib/stats";
import { formatFull } from "@/lib/format";
import { cn } from "@/lib/utils";

const STEPS = 8;

function step(v: number, min: number, max: number) {
  if (max <= min) return STEPS - 1;
  return Math.min(STEPS - 1, Math.floor(((v - min) / (max - min)) * STEPS));
}

export function Heatmap({ data, unit }: { data: HeatmapData; unit: string }) {
  const [hover, setHover] = useState<{ r: number; c: number } | null>(null);
  const hv = hover ? data.values[hover.r][hover.c] : null;

  return (
    <div>
      <div className="overflow-x-auto pb-1">
        <div
          className="grid min-w-[320px] gap-[2px] sm:gap-[3px]"
          style={{ gridTemplateColumns: `2.25rem repeat(${data.cols.length}, minmax(0, 1fr))` }}
          onMouseLeave={() => setHover(null)}
        >
          <span />
          {data.cols.map((c) => (
            <span key={c} className="pb-1 text-center text-[10px] text-subtle-foreground sm:text-[11px]">
              {c}
            </span>
          ))}
          {data.rows.map((row, r) => (
            <Row key={row}>
              <span className="flex items-center text-[11px] text-subtle-foreground">{row}</span>
              {data.cols.map((col, c) => {
                const v = data.values[r][c];
                const active = hover?.r === r && hover?.c === c;
                return (
                  <button
                    type="button"
                    key={col}
                    onMouseEnter={() => setHover({ r, c })}
                    onFocus={() => setHover({ r, c })}
                    aria-label={`${row} ${col}: ${v === null ? "no data" : `${formatFull(v, 1)} ${unit}`}`}
                    className={cn(
                      "h-6 rounded-[4px] sm:h-8 sm:rounded-[5px] transition-[box-shadow,transform] duration-100 focus-visible:outline-none",
                      v === null && "bg-[repeating-linear-gradient(135deg,var(--muted),var(--muted)_3px,transparent_3px,transparent_6px)]",
                      active && "ring-2 ring-foreground/70 ring-offset-1 ring-offset-card",
                    )}
                    style={v === null ? undefined : { background: `var(--seq-${step(v, data.min, data.max)})` }}
                  />
                );
              })}
            </Row>
          ))}
        </div>
      </div>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="min-h-5 text-[13px] text-muted-foreground" aria-live="polite">
          {hover ? (
            <>
              <span className="font-medium text-foreground">
                {data.rows[hover.r]} · {data.cols[hover.c]}
              </span>
              {": "}
              {hv === null ? "no data in range" : `${formatFull(hv, 1)} ${unit}`}
              {hv !== null && data.counts[hover.r][hover.c] > 1 && (
                <span className="text-subtle-foreground"> (average of {data.counts[hover.r][hover.c]} periods)</span>
              )}
            </>
          ) : (
            "Hover a cell for its value."
          )}
        </p>
        <div className="flex items-center gap-2 text-[11px] text-subtle-foreground">
          <span className="tabular">{formatFull(data.min, 0)}</span>
          <div className="flex gap-[2px]">
            {Array.from({ length: STEPS }, (_, i) => (
              <span key={i} className="h-2.5 w-5 first:rounded-l-[3px] last:rounded-r-[3px]" style={{ background: `var(--seq-${i})` }} />
            ))}
          </div>
          <span className="tabular">{formatFull(data.max, 0)}</span>
        </div>
      </div>
    </div>
  );
}

function Row({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
