import type { ReactNode } from "react";

export interface TooltipRow {
  key: string;
  label: string;
  color: string;
  value: ReactNode;
  emphasis?: boolean;
  dashed?: boolean;
}

export function TooltipCard({ title, rows, footer }: { title: ReactNode; rows: TooltipRow[]; footer?: ReactNode }) {
  return (
    <div className="min-w-44 rounded-xl border bg-popover/95 px-3 py-2.5 text-xs shadow-lg backdrop-blur-sm">
      <p className="mb-1.5 font-medium text-foreground">{title}</p>
      <div className="flex flex-col gap-1">
        {rows.map((r) => (
          <div key={r.key} className="flex items-center gap-2">
            <Swatch color={r.color} line={r.dashed} />
            <span className={r.emphasis ? "font-medium text-foreground" : "text-muted-foreground"}>{r.label}</span>
            <span className="ml-auto pl-3 font-medium text-foreground tabular">{r.value}</span>
          </div>
        ))}
      </div>
      {footer && <div className="mt-2 border-t pt-1.5 text-muted-foreground">{footer}</div>}
    </div>
  );
}

export function Swatch({ color, line }: { color: string; line?: boolean }) {
  if (line) return <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: color }} />;
  return <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: color }} />;
}

export const axisProps = {
  tick: { fill: "var(--chart-axis)", fontSize: 11 },
  tickLine: false,
  axisLine: false,
} as const;
