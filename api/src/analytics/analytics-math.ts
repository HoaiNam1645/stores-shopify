/**
 * Hàm thuần cho Thống kê: khoảng ngày, kỳ so sánh, gom theo tuần, % thay đổi.
 * Ngày luôn ở dạng "YYYY-MM-DD" theo lịch của store (không qua múi giờ máy chủ).
 */

export type CompareMode = 'previous_period' | 'previous_year' | 'none';
export interface DayRange {
  from: string;
  to: string;
}

const DAY_MS = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isDay(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function toDate(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

export function fromDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  return fromDate(new Date(toDate(day).getTime() + n * DAY_MS));
}

/** Số ngày trong khoảng, tính cả hai đầu. */
export function lengthOf(r: DayRange): number {
  return Math.round((toDate(r.to).getTime() - toDate(r.from).getTime()) / DAY_MS) + 1;
}

export function daysOf(r: DayRange): string[] {
  const n = lengthOf(r);
  return Array.from({ length: Math.max(0, n) }, (_, i) => addDays(r.from, i));
}

/** Lùi một năm; 29/2 → 28/2. */
export function minusYear(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y - 1, m, 0)).getUTCDate();
  return `${y - 1}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** Kỳ so sánh: kỳ trước cùng độ dài liền trước, hoặc cùng ngày năm trước. */
export function compareRange(r: DayRange, mode: CompareMode): DayRange | null {
  if (mode === 'none') return null;
  if (mode === 'previous_year') return { from: minusYear(r.from), to: minusYear(r.to) };
  const n = lengthOf(r);
  return { from: addDays(r.from, -n), to: addDays(r.from, -1) };
}

/** Ngày đầu tuần (thứ Hai) chứa ngày này. */
export function weekStart(day: string): string {
  const dow = (toDate(day).getUTCDay() + 6) % 7;
  return addDays(day, -dow);
}

/** "Hôm nay" theo múi giờ của store. */
export function todayIn(timeZone: string, now = new Date()): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((x) => [x.type, x.value]),
  ) as Record<string, string>;
  return `${p.year}-${p.month}-${p.day}`;
}

/** % thay đổi; null khi kỳ trước bằng 0 (không chia được) hoặc thiếu số. */
export function pctChange(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null || prev === 0) return null;
  return (cur - prev) / Math.abs(prev);
}

export function ratio(a: number, b: number): number | null {
  return b ? a / b : null;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Tỷ giá cho một ngày: lấy tỷ giá của ngày đó, hoặc ngày làm việc gần nhất trước đó (tối đa 7 ngày).
 * rates: ngày → usd cho 1 đơn vị.
 */
export function rateOn(rates: Map<string, number>, day: string): number | null {
  for (let i = 0; i <= 7; i++) {
    const r = rates.get(addDays(day, -i));
    if (r !== undefined) return r;
  }
  return null;
}
