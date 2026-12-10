import { useState } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import type { Category } from "@/lib/api";
import { CATEGORY_BY_CODE } from "@/lib/catalog";
import { formatFull, formatPct, formatUnits } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Swatch, TooltipCard } from "./ChartTooltip";

interface Slice {
  category: Category;
  units: number;
  share: number;
}

export function DonutChart({ data, total }: { data: Slice[]; total: number }) {
  const [hover, setHover] = useState<Category | null>(null);
  // Fixed category order keeps each slice in the same place as filters change.
  const slices = [...data].sort((a, b) => a.category.localeCompare(b.category));
  const focus = data.find((d) => d.category === hover);

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row lg:flex-col xl:flex-row">
      <div className="relative size-44 shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={slices}
              dataKey="units"
              nameKey="category"
              innerRadius="68%"
              outerRadius="100%"
              paddingAngle={slices.length > 1 ? 1.2 : 0}
              stroke="var(--card)"
              strokeWidth={2}
              startAngle={90}
              endAngle={-270}
              animationDuration={500}
              onMouseEnter={(_, i) => setHover(slices[i].category)}
              onMouseLeave={() => setHover(null)}
            >
              {slices.map((s) => (
                <Cell
                  key={s.category}
                  fill={CATEGORY_BY_CODE[s.category].color}
                  opacity={hover && hover !== s.category ? 0.35 : 1}
                  style={{ transition: "opacity 150ms" }}
                />
              ))}
            </Pie>
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const s = payload[0].payload as Slice;
                return (
                  <TooltipCard
                    title={`${s.category} · ${CATEGORY_BY_CODE[s.category].name}`}
                    rows={[
                      { key: "u", label: "Units", color: CATEGORY_BY_CODE[s.category].color, value: formatFull(s.units) },
                      { key: "s", label: "Share", color: "transparent", value: formatPct(s.share * 100) },
                    ]}
                  />
                );
              }}
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-lg font-semibold tracking-tight tabular">
            {focus ? formatPct(focus.share * 100) : formatUnits(total)}
          </span>
          <span className="text-[11px] text-muted-foreground">{focus ? focus.category : "units"}</span>
        </div>
      </div>
      <ul className="grid w-full grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-1 lg:grid-cols-2 xl:grid-cols-1">
        {data.map((s) => (
          <li
            key={s.category}
            onMouseEnter={() => setHover(s.category)}
            onMouseLeave={() => setHover(null)}
            className={cn(
              "flex items-center gap-2 rounded-md text-[13px] transition-opacity",
              hover && hover !== s.category && "opacity-50",
            )}
          >
            <Swatch color={CATEGORY_BY_CODE[s.category].color} />
            <span className="text-muted-foreground">{s.category}</span>
            <span className="ml-auto font-medium tabular">{formatPct(s.share * 100)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
