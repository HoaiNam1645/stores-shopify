import { computeMissingScopes, normalizeDomain, startOfDayInZone } from './shopify.client.js';

describe('normalizeDomain', () => {
  it.each([
    ['store-a', 'store-a.myshopify.com'],
    ['Store-A.myshopify.com', 'store-a.myshopify.com'],
    ['https://store-a.myshopify.com/admin/products', 'store-a.myshopify.com'],
    ['  n80x74-h7.myshopify.com ', 'n80x74-h7.myshopify.com'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeDomain(input)).toBe(expected);
  });

  it.each(['', 'maconor.com', 'store a', '-bad.myshopify.com', 'a.b.myshopify.com'])('từ chối %j', (input) => {
    expect(normalizeDomain(input)).toBeNull();
  });
});

describe('computeMissingScopes', () => {
  it('quyền write bao gồm read cùng tên', () => {
    const granted = ['write_products', 'write_publications', 'write_files', 'write_themes', 'write_orders', 'write_reports'];
    expect(computeMissingScopes(granted)).toEqual([]);
  });

  it('liệt kê scope còn thiếu theo thứ tự MVP', () => {
    expect(computeMissingScopes(['write_products', 'read_orders'])).toEqual([
      'write_publications',
      'write_files',
      'read_themes',
      'read_reports',
    ]);
  });
});

describe('startOfDayInZone', () => {
  it('00:00 giờ Việt Nam là 17:00 UTC hôm trước', () => {
    const now = new Date('2026-11-27T08:30:00Z'); // 15:30 tại Hà Nội
    expect(startOfDayInZone(now, 'Asia/Ho_Chi_Minh').toISOString()).toBe('2026-11-26T17:00:00.000Z');
  });

  it('dùng ngày theo múi giờ store, không theo UTC', () => {
    const now = new Date('2026-11-27T02:00:00Z'); // 21:00 ngày 26 tại New York
    expect(startOfDayInZone(now, 'America/New_York').toISOString()).toBe('2026-11-26T05:00:00.000Z');
  });
});
