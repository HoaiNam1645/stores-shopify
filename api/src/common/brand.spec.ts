import { afterEach, describe, expect, it, vi } from 'vitest';

const load = async (name?: string) => {
  vi.resetModules();
  if (name === undefined) delete process.env.BRAND_NAME;
  else process.env.BRAND_NAME = name;
  return import('./brand.js');
};

describe('tên hệ thống', () => {
  afterEach(() => {
    delete process.env.BRAND_NAME;
    vi.resetModules();
  });

  it('mặc định Macor, khoá kỹ thuật macor (giữ nguyên hệ thống đang chạy)', async () => {
    expect(await load()).toMatchObject({ BRAND_NAME: 'Macor', BRAND_SLUG: 'macor' });
    expect(await load('  ')).toMatchObject({ BRAND_NAME: 'Macor', BRAND_SLUG: 'macor' });
  });

  it('đặt BRAND_NAME thì khoá kỹ thuật viết thường, bỏ dấu, chỉ chữ số và gạch dưới', async () => {
    expect(await load('Japa')).toMatchObject({ BRAND_NAME: 'Japa', BRAND_SLUG: 'japa' });
    expect(await load('Nhà Đẹp Store')).toMatchObject({ BRAND_NAME: 'Nhà Đẹp Store', BRAND_SLUG: 'nha_ep_store' });
  });
});
