import { createTestApp, createUser, loginAs, resetDb, type TestContext } from './helpers.js';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetDb(ctx.prisma);
  ctx.listIdeas.reset();
});

async function user() {
  await createUser(ctx.prisma, { email: 'u@x.com' });
  return loginAs(ctx.app, 'u@x.com');
}

describe('List Ideas: tra cứu', () => {
  it('từ khoá: kết quả kèm ảnh, shop, "đang lên"; lưu lại sản phẩm và shop', async () => {
    const u = await user();
    const r = (await u.post('/api/list-ideas/lookup').send({ q: 'calendar' }).expect(200)).body;
    expect(r).toMatchObject({ kind: 'search', query: 'calendar', total: 3, nextOffset: null, shop: null });
    expect(r.items.map((i: { listingId: string }) => i.listingId)).toEqual(['1000001', '1000002', '1000003']);
    expect(r.items[0]).toMatchObject({ title: 'Hot Democrats Calendar 2027', price: 24.99, currency: 'USD', favorites: 30, favPerDay: 3, ageDays: 10, shopName: 'CalShop', image: 'https://cdn.img.test/1000001-570.jpg' });
    expect(r.items[2].title).toBe("Dog Mom's Calendar");
    // Tìm không kèm ảnh: lấy lại theo lô một lần. Chỉ xem: không lưu gì.
    expect(ctx.listIdeas.calls).toEqual(['search:calendar', 'batch:3']);
    expect(await ctx.prisma.listIdeaProduct.count()).toBe(0);
    expect(await ctx.prisma.listIdeaShop.count()).toBe(0);
    expect(r.saved).toBeNull();

    const cheap = (await u.post('/api/list-ideas/lookup').send({ q: 'calendar', sort: 'price_asc' }).expect(200)).body;
    expect(cheap.items.map((i: { price: number }) => i.price)).toEqual([19.99, 22.99, 24.99]);
  });

  it('link trang tìm kiếm, link sản phẩm, mã sản phẩm', async () => {
    const u = await user();
    const s = (await u.post('/api/list-ideas/lookup').send({ q: 'https://www.market.test/search?q=coffee%20mug' }).expect(200)).body;
    expect(s).toMatchObject({ kind: 'search', query: 'coffee mug', total: 1 });
    const l = (await u.post('/api/list-ideas/lookup').send({ q: 'https://www.market.test/listing/1000001/hot-democrats?ref=x' }).expect(200)).body;
    expect(l).toMatchObject({ kind: 'listing', total: 1, shop: { name: 'CalShop', soldCount: 2063, title: 'Funny & Hot Calendars' } });
    expect(l.items[0].listingId).toBe('1000001');
    await u.post('/api/list-ideas/lookup').send({ q: '1000002' }).expect(200);
    const gone = await u.post('/api/list-ideas/lookup').send({ q: 'https://www.market.test/listing/99999/x' }).expect(404);
    expect(gone.body.message).toContain('Không tìm thấy');
  });

  it('link shop: thông tin shop và sản phẩm đang bán (mới nhất trước); shop không có thì báo', async () => {
    const u = await user();
    const r = (await u.post('/api/list-ideas/lookup').send({ q: 'https://www.market.test/shop/CalShop?ref=shop_profile&listing_id=1000001' }).expect(200)).body;
    expect(r).toMatchObject({ kind: 'shop', query: 'CalShop', total: 3, shop: { shopId: '10', name: 'CalShop', soldCount: 2063, reviewCount: 129, activeCount: 3 } });
    expect(r.items.map((i: { listingId: string }) => i.listingId)).toEqual(['1000003', '1000001', '1000002']);
    await u.post('/api/list-ideas/lookup').send({ q: 'https://www.market.test/shop/NoSuchShop' }).expect(404);
  });

  it('chi tiết: ảnh, mô tả, tag, đánh giá tổng và 30 ngày', async () => {
    const u = await user();
    const p = (await u.get('/api/list-ideas/products/1000001').expect(200)).body.product;
    expect(p).toMatchObject({ listingId: '1000001', description: 'About Hot Democrats Calendar 2027 & more', images: ['https://cdn.img.test/1000001.jpg'], tags: ['calendar', 'gift'], reviewCount: 2, reviews30d: 1, shop: { name: 'CalShop' } });
    // Chỉ xem: không lưu
    expect(await ctx.prisma.listIdeaProduct.count()).toBe(0);
    await u.get('/api/list-ideas/products/abc').expect(404);
  });

  it('đầu vào sai; cần đăng nhập', async () => {
    const u = await user();
    await u.post('/api/list-ideas/lookup').send({ q: '' }).expect(400);
    const bad = await u.post('/api/list-ideas/lookup').send({ q: 'https://www.market.test/about' }).expect(400);
    expect(bad.body.message[0]).toContain('Không nhận ra link');
    await (await import('supertest')).default(ctx.app.getHttpServer()).post('/api/list-ideas/lookup').send({ q: 'x' }).expect(401);
  });
});

describe('List Ideas: cào khi xác nhận', () => {
  it('từ khoá: cào tới số lượng chọn, kèm đánh giá; tra cứu lại thấy đã cào; cào lại cập nhật cùng bản', async () => {
    const u = await user();
    const r = (await u.post('/api/list-ideas/crawls').send({ q: 'calendar', limit: 2 }).expect(201)).body.crawl;
    expect(r).toMatchObject({ kind: 'search', query: 'calendar', total: 3, count: 2, withReviews: true });
    expect(await ctx.prisma.listIdeaProduct.count()).toBe(2);
    expect((await ctx.prisma.listIdeaProduct.findUniqueOrThrow({ where: { listingId: '1000001' } })).reviews30d).toBe(1);

    const look = (await u.post('/api/list-ideas/lookup').send({ q: 'https://www.market.test/search?q=Calendar' }).expect(200)).body;
    expect(look.saved).toMatchObject({ id: r.id, count: 2 });

    const again = (await u.post('/api/list-ideas/crawls').send({ q: 'calendar', limit: 50, withReviews: false }).expect(201)).body.crawl;
    expect(again).toMatchObject({ id: r.id, count: 3, withReviews: false });
    expect(await ctx.prisma.listIdeaCrawl.count()).toBe(1);
    expect(await ctx.prisma.listIdeaCrawlItem.count()).toBe(3);
  });

  it('shop và một sản phẩm; xem lại từ dữ liệu đã lưu (không gọi nguồn); danh sách lần cào', async () => {
    const u = await user();
    const shop = (await u.post('/api/list-ideas/crawls').send({ q: 'https://www.market.test/shop/CalShop' }).expect(201)).body.crawl;
    expect(shop).toMatchObject({ kind: 'shop', query: 'CalShop', count: 3, shop: { name: 'CalShop', soldCount: 2063 } });
    await u.post('/api/list-ideas/crawls').send({ q: '/listing/2000001' }).expect(201);

    ctx.listIdeas.calls = [];
    const saved = (await u.get(`/api/list-ideas/crawls/${shop.id}`).expect(200)).body;
    expect(saved.items.map((i: { listingId: string }) => i.listingId)).toEqual(['1000003', '1000001', '1000002']);
    expect(saved.items[1]).toMatchObject({ title: 'Hot Democrats Calendar 2027', shopName: 'CalShop', reviewCount: 2, reviews30d: 1, favPerDay: 3 });
    expect(ctx.listIdeas.calls).toEqual([]);

    const list = (await u.get('/api/list-ideas/crawls').expect(200)).body.crawls;
    expect(list.map((c: { kind: string; query: string; count: number }) => [c.kind, c.query, c.count])).toEqual([['listing', '2000001', 1], ['shop', 'CalShop', 3]]);
    expect(list[1].thumbs).toHaveLength(3);
    expect(list[1].createdBy).toMatchObject({ name: expect.any(String) });
  });

  it('cào một sản phẩm: lưu toàn bộ đánh giá (nội dung, ảnh), trang chi tiết hiện từ bản đã lưu', async () => {
    const u = await user();
    const now = Math.floor(Date.now() / 1000);
    // 150 đánh giá (2 trang nguồn): mỗi 10 cái có một ảnh; một ảnh link http bị bỏ.
    ctx.listIdeas.reviewsOf.set(
      2000001,
      Array.from({ length: 150 }, (_, k) => ({
        created_timestamp: now - k * 86_400,
        rating: 5 - (k % 2),
        review: k === 3 ? '  ' : `Đẹp lắm ${k}`,
        language: 'en',
        image_url_fullxfull: k === 20 ? 'http://cdn.img.test/r20.jpg' : k % 10 === 0 ? `https://cdn.img.test/r${k}.jpg` : null,
      })),
    );
    // Chưa cào: chi tiết hiện 100 đánh giá mới nhất từ nguồn.
    const before = (await u.get('/api/list-ideas/products/2000001').expect(200)).body.product;
    expect(before).toMatchObject({ reviewCount: 150, reviewsSavedAt: null });
    expect(before.reviews).toHaveLength(100);

    await u.post('/api/list-ideas/crawls').send({ q: '/listing/2000001' }).expect(201);
    expect(ctx.listIdeas.calls.filter((c) => c.startsWith('reviews:2000001'))).toContain('reviews:2000001:100');
    expect(await ctx.prisma.listIdeaReview.count({ where: { listingId: '2000001' } })).toBe(150);
    const p = (await u.get('/api/list-ideas/products/2000001').expect(200)).body.product;
    expect(p.reviewsSavedAt).toEqual(expect.any(String));
    expect(p.reviews).toHaveLength(150);
    expect(p.reviews[0]).toMatchObject({ rating: 5, text: 'Đẹp lắm 0', language: 'en', image: 'https://cdn.img.test/r0.jpg' });
    expect(p.reviews[3].text).toBeNull();
    expect(p.reviews[20].image).toBeNull();
    expect(p.reviews.filter((r: { image: string | null }) => r.image)).toHaveLength(14);

    // Xoá lần cào: sản phẩm và đánh giá đi theo.
    const c = (await u.get('/api/list-ideas/crawls').expect(200)).body.crawls[0];
    await u.delete(`/api/list-ideas/crawls/${c.id}`).expect((r) => expect([200, 204]).toContain(r.status));
    expect(await ctx.prisma.listIdeaReview.count()).toBe(0);
  });

  it('xoá: chỉ người cào hoặc Admin; sản phẩm không còn thuộc lần cào nào thì xoá theo', async () => {
    const u = await user();
    await createUser(ctx.prisma, { email: 'u2@x.com' });
    await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
    const u2 = await loginAs(ctx.app, 'u2@x.com');
    const admin = await loginAs(ctx.app, 'admin@x.com');
    const kw = (await u.post('/api/list-ideas/crawls').send({ q: 'calendar', withReviews: false }).expect(201)).body.crawl;
    const one = (await u.post('/api/list-ideas/crawls').send({ q: '1000001', withReviews: false }).expect(201)).body.crawl;
    await u2.delete(`/api/list-ideas/crawls/${kw.id}`).expect(403);
    await u.delete(`/api/list-ideas/crawls/${kw.id}`).expect(204);
    // 1000001 vẫn thuộc lần cào sản phẩm: giữ; 1000002, 1000003 xoá
    expect((await ctx.prisma.listIdeaProduct.findMany({ select: { listingId: true } })).map((p) => p.listingId)).toEqual(['1000001']);
    await admin.delete(`/api/list-ideas/crawls/${one.id}`).expect(204);
    expect(await ctx.prisma.listIdeaProduct.count()).toBe(0);
    expect(await ctx.prisma.listIdeaShop.count()).toBe(0);
    await u.get(`/api/list-ideas/crawls/${one.id}`).expect(404);
  });

  it('giới hạn số lượng; đầu vào sai', async () => {
    const u = await user();
    const r = await u.post('/api/list-ideas/crawls').send({ q: 'calendar', limit: 501 }).expect(400);
    expect(r.body.message[0]).toContain('Tối đa 500');
    await u.post('/api/list-ideas/crawls').send({ q: 'https://www.market.test/about' }).expect(400);
    await u.post('/api/list-ideas/crawls').send({ q: '/shop/NoSuchShop' }).expect(404);
  });
});

describe('List Ideas: store Shopify (trình duyệt đọc, server lưu)', () => {
  const item = (n: number, over: Record<string, unknown> = {}) => ({
    id: 9000 + n,
    handle: `mug-${n}`,
    title: `Funny Mug ${n}`,
    bodyHtml: '<p>Nice <b>mug</b></p><script>alert(1)</script><img src="x" onerror="y()">',
    vendor: 'Gifty',
    productType: 'Mug',
    tags: ['mug', 'gift'],
    publishedAt: '2026-11-20T10:00:00-05:00',
    images: [`https://cdn.shop.test/mug-${n}.jpg`],
    options: [{ name: 'Size', values: ['11oz', '15oz'] }],
    variants: [
      { id: 1, title: '11oz', option1: '11oz', price: 16, compareAt: 25, sku: 'M11', available: true },
      { id: 2, title: '15oz', option1: '15oz', price: 19, compareAt: null, sku: 'M15', available: true },
    ],
    ...over,
  });
  const body = (over: Record<string, unknown> = {}) => ({ kind: 'shop', domain: 'gifty.test', shop: { name: 'Gifty Gifts', currency: 'USD', productCount: 15000 }, total: 15000, items: [item(1), item(2)], ...over });

  it('lưu store: giá thấp/cao, giá gạch, biến thể đủ để đăng lại; mô tả đã lọc; báo đã cào; gửi theo đợt', async () => {
    const u = await user();
    const r = (await u.post('/api/list-ideas/imports').send(body()).expect(201)).body.crawl;
    expect(r).toMatchObject({ source: 'shopify', kind: 'shop', query: 'Gifty Gifts', total: 15000, count: 2, shop: { name: 'Gifty Gifts', source: 'shopify', url: 'https://gifty.test', activeCount: 15000 } });
    const p = await ctx.prisma.listIdeaProduct.findUniqueOrThrow({ where: { listingId: 'shp-9001' } });
    expect(p).toMatchObject({ source: 'shopify', shopId: 'shp-gifty.test', price: 16, priceMax: 19, compareAt: 25, currency: 'USD', url: 'https://gifty.test/products/mug-1', productType: 'Mug', vendor: 'Gifty', variantCount: 2, hasVariations: true });
    expect(p.description).toBe('<p>Nice <b>mug</b></p><img src="x" />');
    expect(p.description).not.toContain('script');
    expect(p.description).not.toContain('onerror');
    expect((p.variants as { sku: string }[]).map((v) => v.sku)).toEqual(['M11', 'M15']);

    const saved = (await u.get('/api/list-ideas/imports/saved?kind=shop&domain=GIFTY.test').expect(200)).body.saved;
    expect(saved).toMatchObject({ id: r.id, count: 2 });

    // Đợt tiếp theo: nối thêm, không trùng
    const more = (await u.post('/api/list-ideas/imports').send(body({ items: [item(2), item(3)], append: true })).expect(201)).body.crawl;
    expect(more).toMatchObject({ id: r.id, count: 3 });
    // Cào lại từ đầu: thay danh sách
    const again = (await u.post('/api/list-ideas/imports').send(body({ items: [item(4)] })).expect(201)).body.crawl;
    expect(again).toMatchObject({ id: r.id, count: 1 });

    const view = (await u.get(`/api/list-ideas/crawls/${r.id}`).expect(200)).body;
    expect(view.items[0]).toMatchObject({ listingId: 'shp-9004', source: 'shopify', price: 16, priceMax: 19, variantCount: 2, productType: 'Mug', shopName: 'Gifty Gifts' });
    const list = (await u.get('/api/list-ideas/crawls').expect(200)).body.crawls;
    expect(list[0]).toMatchObject({ source: 'shopify', kind: 'shop', shopName: 'Gifty Gifts', shopUrl: 'https://gifty.test', thumbs: ['https://cdn.shop.test/mug-4.jpg'] });
  });

  it('collection và một sản phẩm là các bản riêng', async () => {
    const u = await user();
    const c = (await u.post('/api/list-ideas/imports').send(body({ kind: 'collection', collection: 'mugs', collectionTitle: 'Mugs' })).expect(201)).body.crawl;
    expect(c).toMatchObject({ kind: 'collection', query: 'Gifty Gifts / Mugs' });
    const one = (await u.post('/api/list-ideas/imports').send(body({ kind: 'listing', items: [item(7)] })).expect(201)).body.crawl;
    expect(one).toMatchObject({ kind: 'listing', query: 'Funny Mug 7', total: 1, count: 1 });
    expect(await ctx.prisma.listIdeaCrawl.count()).toBe(2);
    await u.post('/api/list-ideas/imports').send(body({ kind: 'collection' })).expect(400);
  });

  it('từ chối dữ liệu xấu: link http, tên miền sai, không biến thể, quá nhiều', async () => {
    const u = await user();
    await u.post('/api/list-ideas/imports').send(body({ items: [item(1, { images: ['http://insecure.test/a.jpg'] })] })).expect(400);
    await u.post('/api/list-ideas/imports').send(body({ items: [item(1, { images: ['javascript:alert(1)'] })] })).expect(400);
    await u.post('/api/list-ideas/imports').send(body({ domain: 'not a domain' })).expect(400);
    await u.post('/api/list-ideas/imports').send(body({ items: [item(1, { variants: [] })] })).expect(400);
    await u.post('/api/list-ideas/imports').send(body({ items: Array.from({ length: 201 }, (_, i) => item(i)) })).expect(400);
    expect(await ctx.prisma.listIdeaProduct.count()).toBe(0);
  });
});
