"use client";

import { useEffect, useId, useState, type ReactNode } from "react";

/**
 * Biểu đồ SVG nhẹ cho Thống kê (không thêm thư viện).
 * Màu chuỗi theo bảng màu đã kiểm định mù màu (thứ tự cố định, không xoay vòng):
 * mỗi store giữ một màu theo vị trí trong danh sách store, lọc store không làm đổi màu store khác.
 *
 * Biểu đồ lấp đầy khung chứa (.chart, flex: 1) nên các card cùng hàng cao bằng nhau,
 * kể cả khi chưa có dữ liệu: vẫn vẽ trục với mốc mặc định và đường ở 0 (như Shopify).
 */
export const SERIES_COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
export const PREV_COLOR = "#9a9ca3";

/** Chiều cao tối thiểu của vùng biểu đồ; card nào cũng có ít nhất chừng này. */
export const MIN_CHART_H = 220;
const PAD = { top: 12, right: 8, bottom: 26, left: 56 };

/** Trục y "đẹp": 0 → max làm tròn, 4 khoảng. */
function niceMax(v: number): number {
  if (v <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / exp;
  const step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return step * exp;
}

/** Kích thước khung chứa; một ResizeObserver mỗi biểu đồ, ngắt khi gỡ. */
function useSize(): [(el: HTMLDivElement | null) => void, { w: number; h: number }] {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 0, h: MIN_CHART_H });
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.max(200, Math.round(e!.contentRect.width)), h: Math.max(MIN_CHART_H, Math.round(e!.contentRect.height)) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, size];
}

function Tooltip({ x, width, children }: { x: number; width: number; children: ReactNode }) {
  const left = Math.min(Math.max(8, x + 12), width - 200);
  return (
    <div className="chart-tip" role="presentation" style={{ left }}>
      {children}
    </div>
  );
}

function YAxis({ max, format, width, height }: { max: number; format: (n: number) => string; width: number; height: number }) {
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  return (
    <g aria-hidden="true">
      {ticks.map((t) => {
        const y = PAD.top + (height - PAD.top - PAD.bottom) * (1 - t / max);
        return (
          <g key={t}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y} y2={y} stroke={t === 0 ? "#cfcfca" : "#efefec"} strokeWidth={1} />
            <text x={PAD.left - 8} y={y + 4} textAnchor="end" className="chart-axis">{format(t)}</text>
          </g>
        );
      })}
    </g>
  );
}

/** Nhãn trục x giãn theo độ rộng thật: mỗi nhãn cần ~52px. */
function XLabels({ labels, x, width, height }: { labels: string[]; x: (i: number) => number; width: number; height: number }) {
  const fit = Math.max(2, Math.floor((width - PAD.left - PAD.right) / 52));
  const every = Math.max(1, Math.ceil(labels.length / fit));
  return (
    <g aria-hidden="true">
      {labels.map((l, i) =>
        i % every === 0 ? (
          <text key={i} x={x(i)} y={height - 8} textAnchor="middle" className="chart-axis">{l}</text>
        ) : null,
      )}
    </g>
  );
}

export interface StackSeries {
  name: string;
  color: string;
  values: number[];
}

/** Cột chồng theo ngày (mỗi store một màu), rê chuột xem từng store và tổng. */
export function StackedBars({ labels, series, format, label, emptyMax = 10 }: { labels: string[]; series: StackSeries[]; format: (n: number) => string; label: string; emptyMax?: number }) {
  const [ref, { w: width, h: H }] = useSize();
  const [hover, setHover] = useState<number | null>(null);
  const totals = labels.map((_, i) => series.reduce((n, s) => n + (s.values[i] ?? 0), 0));
  const peak = Math.max(...totals, 0);
  const max = peak > 0 ? niceMax(peak) : emptyMax;
  const plotW = width - PAD.left - PAD.right;
  const band = plotW / Math.max(1, labels.length);
  const barW = Math.max(2, Math.min(28, band * 0.7));
  const cx = (i: number) => PAD.left + band * i + band / 2;
  const yScale = (v: number) => ((H - PAD.top - PAD.bottom) * v) / max;
  return (
    <div ref={ref} className="chart" onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label={peak > 0 ? label : `${label}: chưa có dữ liệu trong kỳ`}
          onMouseMove={(e) => {
            const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const i = Math.floor((e.clientX - r.left - PAD.left) / band);
            setHover(i >= 0 && i < labels.length ? i : null);
          }}>
          <YAxis max={max} format={format} width={width} height={H} />
          {labels.map((_, i) => {
            let y = H - PAD.bottom;
            const segs = series.map((s) => ({ s, v: s.values[i] ?? 0 })).filter((x) => x.v > 0);
            return (
              <g key={i} opacity={hover === null || hover === i ? 1 : 0.55}>
                {segs.map(({ s, v }, k) => {
                  const h = yScale(v);
                  y -= h;
                  const top = k === segs.length - 1;
                  // Khe 2px màu nền giữa các đoạn; đầu cột bo 4px.
                  const gap = k > 0 ? 2 : 0;
                  return top && h > 4 ? (
                    <path key={s.name} fill={s.color} d={`M${cx(i) - barW / 2},${y + h - gap} V${y + 4} Q${cx(i) - barW / 2},${y} ${cx(i) - barW / 2 + 4},${y} H${cx(i) + barW / 2 - 4} Q${cx(i) + barW / 2},${y} ${cx(i) + barW / 2},${y + 4} V${y + h - gap} Z`} />
                  ) : (
                    <rect key={s.name} x={cx(i) - barW / 2} y={y} width={barW} height={Math.max(0, h - gap)} fill={s.color} />
                  );
                })}
              </g>
            );
          })}
          <XLabels labels={labels} x={cx} width={width} height={H} />
        </svg>
      )}
      {hover !== null && (
        <Tooltip x={cx(hover)} width={width}>
          <strong>{labels[hover]}</strong>
          {series.map((s) => (
            <span key={s.name} className="chart-tip-row"><span className="dot" style={{ background: s.color }} />{s.name}<b>{format(s.values[hover] ?? 0)}</b></span>
          ))}
          {series.length > 1 && <span className="chart-tip-row total">Tổng<b>{format(totals[hover]!)}</b></span>}
        </Tooltip>
      )}
    </div>
  );
}

/**
 * Đường kỳ này (liền) và kỳ trước (xám, nét đứt), canh theo vị trí.
 * Chưa có dữ liệu: trục theo emptyMax, đường phẳng ở 0.
 */
export function LineCompare({ labels, current, previous, format, label, prevLabels, emptyMax = 4 }: { labels: string[]; current: (number | null)[]; previous?: (number | null)[]; prevLabels?: string[]; format: (n: number) => string; label: string; emptyMax?: number }) {
  const [ref, { w: width, h: H }] = useSize();
  const [hover, setHover] = useState<number | null>(null);
  const gid = useId();
  const all = [...current, ...(previous ?? [])].filter((v): v is number => v !== null);
  const peak = Math.max(...all, 0);
  const empty = peak === 0;
  const max = empty ? emptyMax : niceMax(peak);
  // Không có số nào: vẽ đường ở 0 thay vì bỏ trống.
  const cur = empty ? current.map((v) => v ?? 0) : current;
  const prev = previous && empty ? previous.map((v) => v ?? 0) : previous;
  const plotW = width - PAD.left - PAD.right;
  const n = Math.max(1, labels.length - 1);
  const x = (i: number) => PAD.left + (plotW * i) / n;
  const y = (v: number) => PAD.top + (H - PAD.top - PAD.bottom) * (1 - v / max);
  const path = (vals: (number | null)[]) => {
    let d = "";
    let pen = false;
    vals.forEach((v, i) => {
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  return (
    <div ref={ref} className="chart" onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label={empty ? `${label}: chưa có dữ liệu trong kỳ` : label}
          onMouseMove={(e) => {
            const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const i = Math.round(((e.clientX - r.left - PAD.left) / plotW) * n);
            setHover(i >= 0 && i < labels.length ? i : null);
          }}>
          <defs>
            <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={SERIES_COLORS[0]} stopOpacity="0.12" />
              <stop offset="1" stopColor={SERIES_COLORS[0]} stopOpacity="0" />
            </linearGradient>
          </defs>
          <YAxis max={max} format={format} width={width} height={H} />
          {prev && <path d={path(prev)} fill="none" stroke={PREV_COLOR} strokeWidth={2} strokeDasharray="5 4" />}
          {!empty && cur.length > 1 && cur.every((v) => v !== null) && (
            <path d={`${path(cur)}L${x(cur.length - 1)},${H - PAD.bottom}L${x(0)},${H - PAD.bottom}Z`} fill={`url(#${gid})`} />
          )}
          <path d={path(cur)} fill="none" stroke={SERIES_COLORS[0]} strokeWidth={2} strokeLinejoin="round" />
          {cur.length === 1 && cur[0] !== null && <circle cx={x(0)} cy={y(cur[0]!)} r={4} fill={SERIES_COLORS[0]} />}
          {hover !== null && (
            <g aria-hidden="true">
              <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={H - PAD.bottom} stroke="#cfcfca" />
              {cur[hover] !== null && <circle cx={x(hover)} cy={y(cur[hover]!)} r={4} fill={SERIES_COLORS[0]} stroke="#fff" strokeWidth={2} />}
              {prev?.[hover] != null && <circle cx={x(hover)} cy={y(prev[hover]!)} r={4} fill={PREV_COLOR} stroke="#fff" strokeWidth={2} />}
            </g>
          )}
          <XLabels labels={labels} x={x} width={width} height={H} />
        </svg>
      )}
      {hover !== null && (
        <Tooltip x={x(hover)} width={width}>
          <span className="chart-tip-row"><span className="dot" style={{ background: SERIES_COLORS[0] }} />{labels[hover]}<b>{current[hover] == null ? "—" : format(current[hover]!)}</b></span>
          {previous && (
            <span className="chart-tip-row"><span className="dot" style={{ background: PREV_COLOR }} />{prevLabels?.[hover] ?? "Kỳ trước"}<b>{previous[hover] == null ? "—" : format(previous[hover]!)}</b></span>
          )}
        </Tooltip>
      )}
    </div>
  );
}

/** Ô trống giữ đủ chiều cao card, chữ ở giữa. */
export function ChartEmpty({ text = "Chưa có dữ liệu trong kỳ" }: { text?: string }) {
  return <div className="chart-empty">{text}</div>;
}

/** Thanh ngang có nhãn trực tiếp (kênh, sản phẩm, thiết bị…). Trống thì vẫn giữ chiều cao card. */
export function HBars({ rows, format, empty = "Chưa có dữ liệu trong kỳ" }: { rows: { key: string; label: string; value: number; share: number | null; muted?: boolean }[]; format: (n: number) => string; empty?: string }) {
  const max = Math.max(...rows.map((r) => r.value), 0);
  if (!rows.length || max === 0) return <ChartEmpty text={empty} />;
  return (
    <ul className="hbars">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="hbar-head">
            <span className="hbar-label" title={r.label}>{r.label}</span>
            <span><b>{format(r.value)}</b>{r.share !== null && <span className="muted"> · {(r.share * 100).toFixed(1)}%</span>}</span>
          </div>
          <div className="hbar-track"><div className="hbar-fill" style={{ width: `${(r.value / max) * 100}%`, background: r.muted ? "#a9a9a4" : SERIES_COLORS[0] }} /></div>
        </li>
      ))}
    </ul>
  );
}

export function Legend({ items }: { items: { name: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="legend">
      {items.map((i) => (
        <span key={i.name}>
          <span className={i.dashed ? "legend-line dashed" : "legend-swatch"} style={i.dashed ? { borderColor: i.color } : { background: i.color }} />
          {i.name}
        </span>
      ))}
    </div>
  );
}
