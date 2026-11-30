import { addDays, compareRange, daysOf, isDay, lengthOf, minusYear, pctChange, rateOn, todayIn, weekStart } from './analytics-math.js';

describe('analytics-math', () => {
  it('kiểm tra ngày hợp lệ', () => {
    expect(isDay('2026-11-28')).toBe(true);
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('28/11/2026')).toBe(false);
  });

  it('khoảng ngày và kỳ trước cùng độ dài', () => {
    const r = { from: '2026-10-28', to: '2026-11-26' };
    expect(lengthOf(r)).toBe(30);
    expect(daysOf(r)).toHaveLength(30);
    expect(compareRange(r, 'previous_period')).toEqual({ from: '2026-09-28', to: '2026-10-27' });
    expect(compareRange({ from: '2026-11-28', to: '2026-11-28' }, 'previous_period')).toEqual({ from: '2026-11-27', to: '2026-11-27' });
    expect(compareRange(r, 'none')).toBeNull();
  });

  it('cùng kỳ năm trước, kể cả 29/2', () => {
    expect(compareRange({ from: '2026-11-01', to: '2026-11-30' }, 'previous_year')).toEqual({ from: '2025-11-01', to: '2025-11-30' });
    expect(minusYear('2028-02-29')).toBe('2027-02-28');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('đầu tuần là thứ Hai', () => {
    expect(weekStart('2026-11-28')).toBe('2026-11-23'); // thứ Bảy → thứ Hai
    expect(weekStart('2026-11-23')).toBe('2026-11-23');
    expect(weekStart('2026-11-29')).toBe('2026-11-23'); // Chủ nhật
  });

  it('hôm nay theo múi giờ store', () => {
    const now = new Date('2026-11-27T20:00:00Z');
    expect(todayIn('Asia/Ho_Chi_Minh', now)).toBe('2026-11-28');
    expect(todayIn('America/New_York', now)).toBe('2026-11-27');
  });

  it('% thay đổi: kỳ trước bằng 0 thì không tính', () => {
    expect(pctChange(120, 100)).toBeCloseTo(0.2);
    expect(pctChange(80, 100)).toBeCloseTo(-0.2);
    expect(pctChange(5, 0)).toBeNull();
    expect(pctChange(null, 3)).toBeNull();
  });

  it('tỷ giá ngày nghỉ dùng ngày làm việc gần nhất, quá 7 ngày thì không có', () => {
    const rates = new Map([['2026-11-20', 1.1]]);
    expect(rateOn(rates, '2026-11-22')).toBe(1.1);
    expect(rateOn(rates, '2026-11-27')).toBe(1.1);
    expect(rateOn(rates, '2026-11-28')).toBeNull();
  });
});
