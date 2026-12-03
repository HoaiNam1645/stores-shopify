import { refreshPrompt, refreshSize } from './archive-refresh.js';

describe('làm mới mẫu', () => {
  it('kích thước giữ tỉ lệ, chia hết cho 16, trong giới hạn', () => {
    expect(refreshSize(1200, 900)).toBe('2208x1648');
    expect(refreshSize(1000, 1000)).toBe('1920x1920');
    expect(refreshSize(3000, 9000)).toBe('848x2560');
    expect(refreshSize(100, 400)).toBe('auto');
    expect(refreshSize(null, 10)).toBe('auto');
    for (const s of [refreshSize(4961, 3508), refreshSize(2550, 3300)]) {
      const [w, h] = s.split('x').map(Number);
      expect(w! % 16 + h! % 16).toBe(0);
      expect(Math.max(w!, h!)).toBeLessThanOrEqual(2560);
      expect(w! * h!).toBeLessThanOrEqual(3_686_400);
    }
  });

  it('câu lệnh theo cách làm mới', () => {
    expect(refreshPrompt('year', 2027, null)).toContain('replace every printed year');
    expect(refreshPrompt('year', 2027, null)).toContain('2027');
    expect(refreshPrompt('clean', null, null)).toContain('Remove every date-related element');
    const custom = refreshPrompt('custom', null, 'đổi nền sang trắng');
    expect(custom).toContain('đổi nền sang trắng');
    expect(custom).not.toContain('Remove every');
    expect(custom).toContain('Keep everything else exactly');
  });
});
