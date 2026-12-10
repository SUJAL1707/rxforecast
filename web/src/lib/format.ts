const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

export function formatUnits(n: number): string {
  if (!Number.isFinite(n)) return "–";
  return Math.abs(n) >= 10_000 ? compact.format(n) : whole.format(n);
}

export function formatFull(n: number, digits = 0): string {
  if (!Number.isFinite(n)) return "–";
  return n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function formatNumber(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  return n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function formatPct(n: number | null | undefined, digits = 1, signed = false): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  const s = `${Math.abs(n).toFixed(digits)}%`;
  if (!signed) return `${n < 0 ? "-" : ""}${s}`;
  return `${n > 0 ? "+" : n < 0 ? "-" : ""}${s}`;
}

export function axisTick(n: number): string {
  if (Math.abs(n) >= 10_000) return compact.format(n);
  return whole.format(n);
}
