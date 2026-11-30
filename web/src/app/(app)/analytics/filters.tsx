"use client";

import { PERIODS, rangeOf, rangeText, type CompareMode } from "@/lib/analytics";

export interface FilterState {
  period: string;
  custom: { from: string; to: string };
  compare: CompareMode;
}

/** Bộ lọc thời gian + so sánh, dùng chung cho tổng quan và chi tiết store. */
export function PeriodFilters({ value, onChange, compareRange, children }: { value: FilterState; onChange: (v: FilterState) => void; compareRange: { from: string; to: string } | null; children?: React.ReactNode }) {
  const r = rangeOf(value.period, value.custom);
  return (
    <div className="row" style={{ gap: 8 }}>
      <label htmlFor="an-period" className="sr-only">Khoảng thời gian</label>
      <select id="an-period" className="input" style={{ width: "auto" }} value={value.period} onChange={(e) => onChange({ ...value, period: e.target.value, custom: e.target.value === "custom" ? r : value.custom })}>
        {PERIODS.map((p) => (
          <option key={p.value} value={p.value}>{p.value === value.period && p.value !== "custom" ? `${p.label} (${rangeText(r)})` : p.label}</option>
        ))}
      </select>
      {value.period === "custom" && (
        <>
          <label htmlFor="an-from" className="sr-only">Từ ngày</label>
          <input id="an-from" type="date" className="input" style={{ width: "auto" }} value={value.custom.from} max={value.custom.to} onChange={(e) => e.target.value && onChange({ ...value, custom: { ...value.custom, from: e.target.value } })} />
          <label htmlFor="an-to" className="sr-only">Đến ngày</label>
          <input id="an-to" type="date" className="input" style={{ width: "auto" }} value={value.custom.to} min={value.custom.from} onChange={(e) => e.target.value && onChange({ ...value, custom: { ...value.custom, to: e.target.value } })} />
        </>
      )}
      <label htmlFor="an-compare" className="sr-only">So sánh với</label>
      <select id="an-compare" className="input" style={{ width: "auto" }} value={value.compare} onChange={(e) => onChange({ ...value, compare: e.target.value as CompareMode })}>
        <option value="previous_period">So với kỳ trước{value.compare === "previous_period" && compareRange ? ` (${rangeText(compareRange)})` : ""}</option>
        <option value="previous_year">So với cùng kỳ năm trước{value.compare === "previous_year" && compareRange ? ` (${rangeText(compareRange)})` : ""}</option>
        <option value="none">Không so sánh</option>
      </select>
      {children}
    </div>
  );
}

export function KpiCard({ label, value, change, prev, invert }: { label: string; value: string; change: number | null; prev?: string | null; invert?: boolean }) {
  const t = change === null ? null : { ...(() => {
    if (Math.abs(change) < 0.0005) return { text: "0%", cls: "" };
    const good = invert ? change < 0 : change > 0;
    return { text: `${change > 0 ? "▲" : "▼"} ${Math.abs(change * 100).toFixed(1)}%`, cls: good ? "up" : "down" };
  })() };
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value" title={value}>{value}</div>
      <div className={`kpi-delta ${t?.cls ?? ""}`}>
        {t ? t.text : "—"} {prev !== undefined && <span className="muted">· kỳ trước {prev ?? "—"}</span>}
      </div>
    </div>
  );
}
