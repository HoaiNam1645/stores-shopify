import { designSizeFor, scaleSlots, slotsSchema, slug } from './mockup-slots.js';
import { uniqueName } from './zip.js';

const base = { id: 's', corners: [[0, 0], [100, 0], [100, 50], [0, 50]], aspect: 2 };

describe('mockup slots', () => {
  it('điền mặc định và kiểm tra số nút lưới', () => {
    const [s] = slotsSchema.parse([base]);
    expect(s).toMatchObject({ fit: 'cover', shading: 0.6, whitePoint: null, grid: null, design: 0 });
    expect(slotsSchema.safeParse([{ ...base, grid: { cols: 2, rows: 2, offsets: [[0, 0]] } }]).success).toBe(false);
  });

  it('cỡ thiết kế theo cạnh dài nhất, dư 15%, có trần', () => {
    expect(designSizeFor({ corners: [[0, 0], [100, 0], [120, 60], [0, 50]] })).toEqual({ width: Math.ceil(Math.hypot(120, 10) * 1.15), height: Math.ceil(Math.hypot(20, 60) * 1.15) });
    expect(designSizeFor({ corners: [[0, 0], [9000, 0], [9000, 10], [0, 10]] }).width).toBe(4096);
  });

  it('co giãn toạ độ khi đổi ảnh nền', () => {
    const [s] = slotsSchema.parse([{ ...base, grid: { cols: 2, rows: 2, offsets: Array.from({ length: 9 }, () => [2, 4]) } }]);
    const [t] = scaleSlots([s!], 2, 0.5);
    expect(t!.corners[2]).toEqual([200, 25]);
    expect(t!.grid!.offsets[0]).toEqual([4, 2]);
  });

  it('tên file ASCII, tên trùng trong ZIP', () => {
    expect(slug('Lịch Đẹp — tháng 1!')).toBe('Lich-Dep-thang-1');
    expect(slug('***')).toBe('mockup');
    const used = new Set<string>();
    expect(['a.jpg', 'a.jpg', 'a.jpg'].map((n) => uniqueName(n, used))).toEqual(['a.jpg', 'a-2.jpg', 'a-3.jpg']);
  });
});
