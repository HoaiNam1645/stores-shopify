import { IdeasService } from '../src/ideas/ideas.service.js';
import { createTestApp, createUser, loginAs, resetDb, type TestContext } from './helpers.js';

let ctx: TestContext;
let ideas: IdeasService;

beforeAll(async () => {
  ctx = await createTestApp();
  ideas = ctx.app.get(IdeasService);
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetDb(ctx.prisma);
});

async function admin() {
  await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
  return loginAs(ctx.app, 'admin@x.com');
}

async function syncNow(a: Awaited<ReturnType<typeof admin>>) {
  await a.post('/api/ideas/sync').expect(202);
  await ideas.waitSync();
  return (await a.get('/api/ideas/sync').expect(200)).body.run;
}

describe('Đồng bộ Ideas', () => {
  it('kéo đủ shop và mọi trang sản phẩm, ghi tiến độ; chạy lại không trùng', async () => {
    ctx.feline.reset(250);
    const a = await admin();
    const run = await syncNow(a);
    expect(run).toMatchObject({ status: 'SUCCEEDED', pagesDone: 3, pagesTotal: 3, products: 250, stores: 2, removed: 0 });
    expect(await ctx.prisma.ideaProduct.count()).toBe(250);
    await syncNow(a);
    expect(await ctx.prisma.ideaProduct.count()).toBe(250);
    const s = (await a.get('/api/ideas/summary').expect(200)).body;
    expect(s).toMatchObject({ team: 'G024', products: 250, storesWithProducts: 2, totalStores: 2 });
    // Bán chạy hôm nay: 3 đơn (i % 4 = 3), cùng số thì hôm qua nhiều hơn, rồi 30 ngày.
    expect(s.top).toMatchObject({ title: 'Embroidered Sweatshirt 239', soldToday: 3, soldYesterday: 2 });
    expect(s.soldToday).toBeGreaterThan(0);

    const byToday = (await a.get('/api/ideas/products?sort=sold_today&perPage=3').expect(200)).body.data;
    expect(byToday.map((p: { soldToday: number; soldYesterday: number }) => [p.soldToday, p.soldYesterday])).toEqual([[3, 2], [3, 2], [3, 2]]);
    const byYesterday = (await a.get('/api/ideas/products?sort=sold_yesterday&perPage=1').expect(200)).body.data[0];
    expect(byYesterday).toMatchObject({ soldYesterday: 2, soldToday: 3 });
  });

  it('sản phẩm biến mất chỉ bị đánh dấu khi đã lấy đủ mọi trang; lỗi giữa chừng giữ dữ liệu cũ', async () => {
    ctx.feline.reset(250);
    const a = await admin();
    await syncNow(a);
    ctx.feline.products = ctx.feline.products.slice(0, 240);
    ctx.feline.failPage = 2;
    const partial = await syncNow(a);
    expect(partial.status).toBe('PARTIAL');
    expect(partial.error).toContain('productSalesKey');
    expect(await ctx.prisma.ideaProduct.count({ where: { removed: false } })).toBe(250);

    ctx.feline.failPage = null;
    const ok = await syncNow(a);
    expect(ok).toMatchObject({ status: 'SUCCEEDED', removed: 10 });
    expect((await a.get('/api/ideas/products?perPage=100').expect(200)).body.meta.total).toBe(240);
  });

  it('lỗi ngay từ đầu → FAILED; User không được bấm đồng bộ', async () => {
    ctx.feline.reset(10);
    ctx.feline.failPage = 1;
    const a = await admin();
    expect((await syncNow(a)).status).toBe('FAILED');
    await createUser(ctx.prisma, { email: 'u@x.com' });
    const u = await loginAs(ctx.app, 'u@x.com');
    await u.post('/api/ideas/sync').expect(403);
    await u.get('/api/ideas/products').expect(200);
  });
});

describe('Danh sách và chi tiết', () => {
  it('lọc theo shop, tìm theo tên hoặc id, sắp theo bán 30 ngày / mỗi ngày / giá; phân trang', async () => {
    ctx.feline.reset(60);
    const a = await admin();
    await syncNow(a);
    const get = async (q: string) => (await a.get(`/api/ideas/products?${q}`).expect(200)).body;
    const all = await get('perPage=10');
    expect(all.meta).toEqual({ total: 60, page: 1, perPage: 10, lastPage: 6 });
    expect(all.data[0]).toMatchObject({ title: 'Embroidered Sweatshirt 59', sold30d: 59, storeName: 'USUSLCWKED3V', hasDetail: false });
    expect((await get('storeId=523&perPage=100')).meta.total).toBe(30);
    expect((await get('q=sweatshirt 1&perPage=100')).data.map((p: { title: string }) => p.title)).toContain('Embroidered Sweatshirt 12');
    expect((await get(`q=${all.data[1].productId}`)).data).toHaveLength(1);
    expect((await get('sort=price_asc&perPage=1')).data[0].priceMin).toBe(20);
    expect((await get('minSold=50&perPage=100')).meta.total).toBe(10);
    await a.get('/api/ideas/products?sort=abc').expect(400);
  });

  it('chi tiết: lần đầu gọi Feline rồi lưu, lần sau đọc DB; mô tả được làm sạch; báo SKU trùng; làm mới lấy bản mới', async () => {
    ctx.feline.reset(4);
    const a = await admin();
    await syncNow(a);
    const p = ctx.feline.products[1]!;
    const url = `/api/ideas/products/${p.store_id}/${p.product_id}`;
    const d1 = (await a.get(url).expect(200)).body.product;
    expect(d1).toMatchObject({ title: p.title, variants: expect.any(Array), priceMin: 70.8, inventory: 40, category: { name: "Women's Pullover Sweatshirts" } });
    expect(d1.descriptionHtml).toBe('<h2>Áo thêu</h2><p>Cotton link</p>');
    expect(d1.warnings).toContain('3 biến thể dùng SKU trùng nhau (seller SKU trên TikTok); khi đăng Shopify cần SKU riêng');
    await a.get(url).expect(200);
    expect(ctx.feline.detailCalls).toBe(1);
    expect((await a.get('/api/ideas/products?perPage=10')).body.data.find((x: { productId: string }) => x.productId === p.product_id).hasDetail).toBe(true);

    const r = (await a.post(`${url}/refresh`).expect(200)).body.product;
    expect(r.title).toBe(`${p.title} (mới)`);
    expect(ctx.feline.calls.at(-1)).toBe(`detail:${p.store_id}/${p.product_id}:refresh`);
    await a.get('/api/ideas/products/523/khong-co').expect(404);
  });

  it('Feline đồng bộ lại sản phẩm (synced_at mới hơn) → bỏ chi tiết cũ, lần mở sau lấy bản mới', async () => {
    ctx.feline.reset(2);
    const a = await admin();
    await syncNow(a);
    const p = ctx.feline.products[0]!;
    await a.get(`/api/ideas/products/${p.store_id}/${p.product_id}`).expect(200);
    p.synced_at = '2026-11-29T10:00:00+07:00';
    await syncNow(a);
    await a.get(`/api/ideas/products/${p.store_id}/${p.product_id}`).expect(200);
    expect(ctx.feline.detailCalls).toBe(2);
  });
});
