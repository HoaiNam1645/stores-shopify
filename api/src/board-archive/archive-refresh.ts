/** Cách làm mới một mẫu: đổi năm, xoá chữ ngày tháng, hoặc chỉ theo ghi chú. */
export type RefreshMode = 'year' | 'clean' | 'custom';

const KEEP =
  'Change ONLY what is requested above. Everything else must stay exactly as in the original image: the artwork, photos, people, faces, illustrations, layout, composition, crop, fonts, all other text and its spelling, and the canvas size. ' +
  'Do not change any colors: keep the exact same hues, saturation, brightness, contrast, white balance and color grading everywhere, including the replaced text. ' +
  'Do not retouch, restyle, sharpen, blur, smooth, recolor, enhance or "improve" anything. ' +
  'Do not add new elements, borders, watermarks or mockup backgrounds. The output must still be a flat print-ready design, not a photo.';

/** Câu lệnh gửi AI sửa ảnh (tiếng Anh cho model). */
export function refreshPrompt(mode: RefreshMode, year: number | null, note: string | null): string {
  const parts: string[] = ['This image is a print design (artwork for a printed product).'];
  if (mode === 'year') {
    const y = year ?? new Date().getFullYear();
    parts.push(
      `Update it to a ${y} edition: replace every printed year with the single year ${y}. ` +
        `A year range or two-year label also becomes just ${y}: for example "2021-2022", "2022 - 2023" and "2022/23" all become "${y}", never a range like "${y}-${y + 1}". ` +
        `A year split into stacked parts such as "20" above "22" becomes "20" above "${String(y % 100).padStart(2, '0')}". ` +
        'Match the original font, size, color, effects and position of each replaced number.',
      `If the design contains calendar grids of dates, redraw each grid so every date falls on the correct weekday for that month in ${y}, keeping the original grid style and colors.`,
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

const MIN_PX = 655_360;
const MAX_PX = 3_686_400;
const MAX_EDGE = 2560;

/**
 * Kích thước ảnh ra: giữ đúng tỉ lệ và không phóng to hơn ảnh gốc (phí AI tính theo kích thước ảnh ra; phóng to không nét thêm).
 * Hai cạnh chia hết cho 16, tỉ lệ trong 1:3…3:1, không quá 2560 px mỗi cạnh và ~3,7 MP (ngưỡng ổn định của model),
 * ảnh nhỏ thì nâng lên tối thiểu ~0,66 MP. Không rõ kích thước hoặc tỉ lệ quá dài thì để model tự chọn ("auto").
 */
export function refreshSize(width: number | null, height: number | null): string {
  if (!width || !height || width <= 0 || height <= 0) return 'auto';
  const ratio = width / height;
  if (ratio > 3 || ratio < 1 / 3) return 'auto';
  const px = width * height;
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height), Math.sqrt(MAX_PX / px));
  const up = px * scale * scale < MIN_PX;
  const s = up ? Math.sqrt(MIN_PX / px) : scale;
  const r16 = (v: number) => (up ? Math.ceil((v * s) / 16) : Math.floor((v * s) / 16)) * 16;
  const w = r16(width);
  const h = r16(height);
  // Ảnh sát ngưỡng dưới: làm tròn xuống bội 16 có thể tụt dưới mức tối thiểu (1005×655 → 992×640) thì làm tròn lên.
  if (w * h < MIN_PX) return `${Math.ceil((width * s) / 16) * 16}x${Math.ceil((height * s) / 16) * 16}`;
  return `${w}x${h}`;
}

/** Số token một lần gọi AI (usage trong kết quả trả về). */
export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
  /** Phần token đầu vào là ảnh (còn lại là chữ). */
  imageInputTokens: number;
}

/** Giá USD cho 1 triệu token (bảng giá OpenAI, dòng model ảnh gpt-image-2.x, 12/2026). */
export const AI_PRICE = { textIn: 5, imageIn: 8, out: 30 } as const;

/** Chi phí USD một lần gọi. */
export function refreshCost(u: AiUsage): number {
  const text = Math.max(0, u.inputTokens - u.imageInputTokens);
  return (text * AI_PRICE.textIn + u.imageInputTokens * AI_PRICE.imageIn + u.outputTokens * AI_PRICE.out) / 1_000_000;
}

/** Ước tính mỗi ảnh khi chưa có bản nào đo được (ảnh ~1 MP, chất lượng high). */
export const DEFAULT_COST_PER_IMAGE = 0.06;

export const refreshKeyOf = (cardId: string, id: string) => `archive/${cardId}/refresh/${id}.png`;
export const refreshThumbKeyOf = (cardId: string, id: string) => `archive/${cardId}/refresh/${id}.thumb.webp`;
