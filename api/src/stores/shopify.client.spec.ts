import type { AppEnv } from '../common/env.js';
import { computeMissingScopes, normalizeDomain, ShopifyClient, startOfDayInZone } from './shopify.client.js';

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
    const granted = ['write_products', 'write_publications', 'write_files', 'write_metaobjects', 'write_themes', 'write_orders', 'write_reports'];
    expect(computeMissingScopes(granted)).toEqual([]);
  });

  it('liệt kê scope còn thiếu theo thứ tự MVP', () => {
    expect(computeMissingScopes(['write_products', 'read_orders'])).toEqual([
      'write_publications',
      'write_files',
      'write_metaobjects',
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

describe('graphql: gửi lại', () => {
  const client = new ShopifyClient({ shopifyApiVersion: '2026-10' } as AppEnv);
  const run = (once: boolean, fetchMock: () => Promise<Response>) => {
    const f = vi.fn(fetchMock);
    vi.stubGlobal('fetch', f);
    return { f, p: client.graphql('a.myshopify.com', 't', 'mutation { x }', {}, { once }) };
  };
  afterEach(() => vi.unstubAllGlobals());

  it('lệnh tạo mới: mất kết nối hoặc 5xx thì không gửi lại, đánh dấu không rõ kết quả', async () => {
    const a = run(true, () => Promise.reject(new Error('timeout')));
    await expect(a.p).rejects.toMatchObject({ uncertain: true });
    expect(a.f).toHaveBeenCalledTimes(1);
    const b = run(true, () => Promise.resolve(new Response('', { status: 503 })));
    await expect(b.p).rejects.toMatchObject({ uncertain: true });
    expect(b.f).toHaveBeenCalledTimes(1);
  });

  it('lệnh thường vẫn gửi lại khi lỗi tạm thời', async () => {
    let n = 0;
    const a = run(false, () => Promise.resolve(++n === 1 ? new Response('', { status: 503 }) : Response.json({ data: { ok: 1 } })));
    await expect(a.p).resolves.toMatchObject({ data: { ok: 1 } });
    expect(a.f).toHaveBeenCalledTimes(2);
  }, 10_000);
});
