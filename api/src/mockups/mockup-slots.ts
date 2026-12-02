import { z } from 'zod';

const point = z.tuple([z.number().finite(), z.number().finite()]);

/**
 * Một vùng đặt thiết kế trên cảnh. Toạ độ theo điểm ảnh của ảnh nền (liên tục, tâm điểm ảnh ở +0.5).
 * corners: trên-trái, trên-phải, dưới-phải, dưới-trái. grid: độ lệch các nút lưới uốn so với phép chiếu
 * phối cảnh, theo hàng (rows+1 hàng, mỗi hàng cols+1 nút); nút ở 4 góc luôn là 0.
 */
export const slotSchema = z
  .object({
    id: z.string().trim().min(1).max(40),
    name: z.string().trim().max(80).default(''),
    corners: z.array(point).length(4, 'Vùng cần đủ 4 góc'),
    grid: z
      .object({
        cols: z.number().int().min(2).max(6),
        rows: z.number().int().min(2).max(6),
        offsets: z.array(point),
      })
      .nullable()
      .default(null),
    /** Tỉ lệ rộng / cao thật của vùng (dùng khi cắt hoặc đệm thiết kế). */
    aspect: z.number().min(0.05).max(20),
    fit: z.enum(['fill', 'cover', 'contain']).default('cover'),
    /** Cường độ lấy bóng và nếp gấp của ảnh nền, 0..1. */
    shading: z.number().min(0).max(1).default(0.6),
    /** Độ sáng của "giấy trắng" trên ảnh nền, 0..1; null = tự tính. */
    whitePoint: z.number().min(0.05).max(1).nullable().default(null),
    /** Vùng này nhận thiết kế thứ mấy trong bộ (0 = thiết kế đầu tiên). */
    design: z.number().int().min(0).max(9).default(0),
  })
  .refine((s) => !s.grid || s.grid.offsets.length === (s.grid.cols + 1) * (s.grid.rows + 1), { message: 'Số nút lưới không khớp số ô', path: ['grid'] });

export type Slot = z.output<typeof slotSchema>;

export const slotsSchema = z.array(slotSchema).max(12, 'Tối đa 12 vùng mỗi cảnh');

/** Góc vượt quá xa khỏi ảnh nền thì coi là nhập sai. */
export function slotsOutOfBounds(slots: Slot[], width: number, height: number): string | null {
  const pad = Math.max(width, height);
  for (const s of slots) {
    for (const [x, y] of s.corners) {
      if (x < -pad || y < -pad || x > width + pad || y > height + pad) return `Vùng "${s.name || s.id}" có góc nằm quá xa ảnh nền`;
    }
  }
  return null;
}

const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Cỡ ảnh thiết kế cần chuẩn bị cho vùng: theo cạnh dài nhất của tứ giác, dư 15% cho chỗ uốn. */
export function designSizeFor(slot: Pick<Slot, 'corners'>, maxSide = 4096): { width: number; height: number } {
  const [tl, tr, br, bl] = slot.corners as [number, number][];
  const w = Math.max(dist(tl!, tr!), dist(bl!, br!)) * 1.15;
  const h = Math.max(dist(tl!, bl!), dist(tr!, br!)) * 1.15;
  const clamp = (n: number) => Math.min(maxSide, Math.max(16, Math.ceil(n)));
  return { width: clamp(w), height: clamp(h) };
}

/** Đổi kích thước ảnh nền: co giãn toạ độ vùng theo. */
export function scaleSlots(slots: Slot[], sx: number, sy: number): Slot[] {
  const sc = ([x, y]: [number, number]): [number, number] => [x * sx, y * sy];
  return slots.map((s) => ({ ...s, corners: s.corners.map(sc), grid: s.grid ? { ...s.grid, offsets: s.grid.offsets.map(sc) } : null }));
}

/** Tên file an toàn (ASCII), bỏ dấu tiếng Việt. */
export function slug(s: string, max = 60): string {
  return (
    s
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/đ/g, 'd').replace(/Đ/g, 'D')
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, max)
      .replace(/-+$/, '') || 'mockup'
  );
}
