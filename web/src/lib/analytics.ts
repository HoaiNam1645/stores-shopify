/** Kiểu dữ liệu và định dạng cho màn Thống kê (khớp api/src/analytics). */

export interface Kpi {
  value: number | null;
  prev: number | null;
  change: number | null;
}

export type CompareMode = "previous_period" | "previous_year" | "none";

export const PERIODS = [
  { value: "today", label: "Hôm nay" },
  { value: "yesterday", label: "Hôm qua" },
  { value: "7", label: "7 ngày qua" },
  { value: "30", label: "30 ngày qua" },
  { value: "90", label: "90 ngày qua" },
  { value: "month", label: "Tháng này" },
  { value: "last-month", label: "Tháng trước" },
  { value: "365", label: "365 ngày qua" },
  { value: "custom", label: "Tuỳ chọn…" },
] as const;

const pad = (n: number) => String(n).padStart(2, "0");
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Khoảng ngày theo lịch của máy người xem. */
export function rangeOf(period: string, custom: { from: string; to: string }): { from: string; to: string } {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const minus = (n: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - n);
  switch (period) {
    case "today":
      return { from: ymd(today), to: ymd(today) };
    case "yesterday":
      return { from: ymd(minus(1)), to: ymd(minus(1)) };
    case "month":
      return { from: ymd(new Date(today.getFullYear(), today.getMonth(), 1)), to: ymd(today) };
    case "last-month":
      return { from: ymd(new Date(today.getFullYear(), today.getMonth() - 1, 1)), to: ymd(new Date(today.getFullYear(), today.getMonth(), 0)) };
    case "custom":
      return custom;
    default:
      return { from: ymd(minus(Number(period) - 1)), to: ymd(today) };
  }
}

/** 28/10 hoặc 28/10/2025 nếu khác năm hiện tại. */
export function dm(day: string): string {
  const [y, m, d] = day.split("-");
  return y === String(new Date().getFullYear()) ? `${Number(d)}/${Number(m)}` : `${Number(d)}/${Number(m)}/${y}`;
}

export const rangeText = (r: { from: string; to: string } | null) => (r ? (r.from === r.to ? dm(r.from) : `${dm(r.from)} – ${dm(r.to)}`) : "");

export function money(n: number | null | undefined, currency: string | null): string {
  if (n === null || n === undefined) return "—";
  if (!currency) return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  try {
    return n.toLocaleString("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
}

/** Tiền gọn cho trục biểu đồ: $1.2k. */
export function moneyShort(n: number, currency: string | null): string {
  const sym = currency === "USD" ? "$" : "";
  const suffix = currency && currency !== "USD" ? ` ${currency}` : "";
  if (Math.abs(n) >= 1_000_000) return `${sym}${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M${suffix}`;
  if (Math.abs(n) >= 1000) return `${sym}${(n / 1000).toFixed(1).replace(/\.0$/, "")}k${suffix}`;
  // Dưới 10 giữ một chữ số thập phân để vạch $2.5 không thành $3.
  const v = Math.abs(n) < 10 ? String(Number(n.toFixed(1))) : String(Math.round(n));
  return `${sym}${v}${suffix}`;
}

export const count = (n: number | null | undefined) => (n === null || n === undefined ? "—" : Math.round(n).toLocaleString("en-US"));
export const pct = (n: number | null | undefined, digits = 1) => (n === null || n === undefined ? "—" : `${(n * 100).toFixed(digits)}%`);

/** Mũi tên và màu cho % thay đổi. invert: giảm là tốt (ví dụ trả hàng). */
export function delta(change: number | null, invert = false): { text: string; cls: string } {
  if (change === null) return { text: "—", cls: "" };
  if (Math.abs(change) < 0.0005) return { text: "0%", cls: "" };
  const good = invert ? change < 0 : change > 0;
  return { text: `${change > 0 ? "▲" : "▼"} ${Math.abs(change * 100).toFixed(1)}%`, cls: good ? "up" : "down" };
}

export function syncText(at: string | null, error: string | null): { text: string; bad: boolean } {
  if (error) return { text: `Lỗi: ${error}`, bad: true };
  if (!at) return { text: "Đang kéo số lần đầu", bad: false };
  const d = new Date(at);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  const hm = d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
  return { text: mins > 30 ? `Lúc ${hm} ${d.toLocaleDateString("vi-VN")} (cũ)` : `Lúc ${hm}`, bad: mins > 30 };
}

/** % gọn cho trục: 0.25%, 1%, 12.5%. */
export const pctAxis = (n: number) => `${Number((n * 100).toFixed(2))}%`;
