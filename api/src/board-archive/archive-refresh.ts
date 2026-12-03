/** Cách làm mới một mẫu: đổi năm, xoá chữ ngày tháng, hoặc chỉ theo ghi chú. */
export type RefreshMode = 'year' | 'clean' | 'custom';

const KEEP =
  'Keep everything else exactly as it is: the artwork, illustrations, layout, composition, colors, fonts, all other text and its spelling, and the canvas size. ' +
  'Do not add new elements, borders, watermarks or mockup backgrounds. The output must still be a flat print-ready design, not a photo.';

/** Câu lệnh gửi AI sửa ảnh (tiếng Anh cho model). */
export function refreshPrompt(mode: RefreshMode, year: number | null, note: string | null): string {
  const parts: string[] = ['This image is a print design (artwork for a printed product).'];
  if (mode === 'year') {
    parts.push(
      `Update it to the year ${year}: replace every printed year (for example 2019, 2020, 2021, 2022, 2023, 2024 or 2025) with ${year}, matching the original font, size, color, effects and position of each replaced number.`,
      `If the design contains a calendar grid of dates, redraw the grid so every date falls on the correct weekday for the same month in ${year}, keeping the original grid style.`,
    );
  } else if (mode === 'clean') {
    parts.push(
      'Remove every date-related element: printed years, month names, day numbers, weekday names and any calendar grid. ' +
        'Fill the removed areas naturally so they blend seamlessly with the surrounding background and artwork, as if those elements were never there.',
    );
  }
  if (note) parts.push(`Additional instructions from the designer: ${note}`);
  parts.push(KEEP);
  return parts.join('\n');
}

/**
 * Kích thước ảnh ra giữ đúng tỉ lệ ảnh gốc: hai cạnh chia hết cho 16, tỉ lệ trong 1:3…3:1, không quá 2560 px mỗi cạnh
 * và ~3,7 MP (ngưỡng ổn định của model). Không rõ kích thước hoặc tỉ lệ quá dài thì để model tự chọn ("auto").
 */
export function refreshSize(width: number | null, height: number | null): string {
  if (!width || !height || width <= 0 || height <= 0) return 'auto';
  const ratio = width / height;
  if (ratio > 3 || ratio < 1 / 3) return 'auto';
  const scale = Math.min(2560 / Math.max(width, height), Math.sqrt(3_686_400 / (width * height)));
  const r16 = (v: number) => Math.max(256, Math.floor((v * scale) / 16) * 16);
  return `${r16(width)}x${r16(height)}`;
}

export const refreshKeyOf = (cardId: string, id: string) => `archive/${cardId}/refresh/${id}.png`;
export const refreshThumbKeyOf = (cardId: string, id: string) => `archive/${cardId}/refresh/${id}.thumb.webp`;
