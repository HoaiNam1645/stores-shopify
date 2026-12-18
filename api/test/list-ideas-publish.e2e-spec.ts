import { BatchRunner } from '../src/batches/batch-runner.js';
import { PublishRunner } from '../src/listings/publish-runner.js';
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
  ctx.shopify.reset();
  ctx.catalog.reset();
  ctx.images.reset();
});

const IMG = 'https://cdn.shopify.com/s/files/1/';

/** Store đích + template áo + 2 sản phẩm List Ideas: một Marketplace (EUR, một giá), một store Shopify (USD, có Size). */
async function world() {
  await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
  const u = await createUser(ctx.prisma, { email: 'u@x.com' });
  const admin = await loginAs(ctx.app, 'admin@x.com');
  const user = await loginAs(ctx.app, 'u@x.com');
  const store = (await admin.post('/api/stores').send({ name: 'A', domain: 'store-a.myshopify.com', clientId: 'cid', clientSecret: 'secret' }).expect(201)).body.store.id;
  await admin.put(`/api/stores/${store}/members`).send({ userIds: [u.id] }).expect(200);
  const { body } = await admin.get('/api/templates/presets/shirt').expect(200);
  const templateId = (await admin.post('/api/templates').send({ name: 'Áo thun', code: 'TS', kind: 'Áo', config: body.config }).expect(201)).body.template.id;
  await ctx.prisma.listIdeaShop.create({ data: { shopId: 's1', name: 'CalendarCo' } });
  await ctx.prisma.listIdeaProduct.create({
    data: { listingId: '123456', shopId: 's1', title: 'Funny Calendar 2027 A4 | Gift', description: 'Line one\n\nA <b> & c', price: 20, currency: 'EUR', image: `${IMG}m1.jpg`, images: [`${IMG}m1.jpg`, `${IMG}m2.jpg`, 'http://bad.example/x.jpg'], hasVariations: true },
  });
  await ctx.prisma.listIdeaReview.createMany({
    data: Array.from({ length: 15 }, (_, position) => ({
      listingId: '123456',
      position,
      rating: 4 + (position % 2),
      text: `Review thật ${position}`,
      language: 'en',
      postedAt: new Date(Date.UTC(2026, 10, 1 + position)),
    })),
  });
  await ctx.prisma.listIdeaProduct.update({ where: { listingId: '123456' }, data: { reviewsSavedAt: new Date() } });
  await ctx.prisma.listIdeaShop.create({ data: { shopId: 'shop.example', source: 'shopify', name: 'shop.example' } });
  await ctx.prisma.listIdeaProduct.create({
    data: {
      listingId: '9001',
      source: 'shopify',
      shopId: 'shop.example',
      title: 'Mama Tee',
      description: '<p>Soft tee</p>',
      price: 25,
      currency: 'USD',
      image: `${IMG}t1.jpg`,
      images: [`${IMG}t1.jpg`],
      options: [{ name: 'Size', values: ['S', 'M'] }],
      variants: [
        { id: 1, option1: 'S', price: 25, compareAt: 30, sku: null, image: null },
        { id: 2, option1: 'M', price: 27, compareAt: null, sku: null, image: null },
      ],
    },
  });
  return { admin, user, store, templateId };
}

describe('Đăng sản phẩm List Ideas', () => {
  it('chi tiết: giá quy đổi USD, một giá cho mọi biến thể template; Shopify giữ biến thể', async () => {
    const w = await world();
    const d = (await w.user.get('/api/ideas/products/0/123456').expect(200)).body.product;
    expect(d).toMatchObject({ storeId: 0, storeName: 'CalendarCo', currency: 'USD', priceMin: 22, descriptionHtml: '<p>Line one</p><p>A &lt;b&gt; &amp; c</p>' });
    expect(d.images).toEqual([`${IMG}m1.jpg`, `${IMG}m2.jpg`]);
    expect(d.warnings.join(' ')).toContain('20 EUR');

    const m = (await w.user.post('/api/ideas/products/0/123456/match').send({ templateId: w.templateId }).expect(200)).body;
    expect(m.pricing).toMatchObject({ source: 'TIKTOK', min: 22, max: 22, unpriced: [] });
    expect(m.pricing.priced).toBe(m.templateVariantCount);
    expect(m.warnings[0]).toContain('không có biến thể');

    const s = (await w.user.post('/api/ideas/products/0/9001/match').send({ templateId: w.templateId }).expect(200)).body;
    expect(s.pricing).toMatchObject({ min: 25, max: 27 });
    await w.user.get('/api/ideas/products/0/nope').expect(404);

    // Không có biến thể: gợi ý template theo loại sản phẩm trong tên.
    expect((await w.user.get('/api/ideas/products/0/123456/suggest').expect(200)).body).toMatchObject({ templateId: null, confidence: 'low' });
    await ctx.prisma.listIdeaProduct.update({ where: { listingId: '123456' }, data: { title: 'Funny Cat T-Shirt, Gift Tee' } });
    const sg = (await w.user.get('/api/ideas/products/0/123456/suggest').expect(200)).body;
    expect(sg).toMatchObject({ templateId: w.templateId, confidence: 'medium' });
    expect(sg.summary).toContain('theo loại sản phẩm');
  });

  it('đăng lẻ: tải ảnh, lưu nguồn LIST_IDEAS, cảnh báo trùng khi đăng lại', async () => {
    const w = await world();
    const prep = (await w.user.post('/api/ideas/products/0/123456/prepare').expect(200)).body;
    expect(prep).toMatchObject({ source: { platform: 'LIST_IDEAS', storeId: 0, productId: '123456' }, title: 'Funny Calendar 2027 A4 | Gift' });
    expect(prep.images).toHaveLength(2);
    const m = (await w.user.post('/api/ideas/products/0/123456/match').send({ templateId: w.templateId }).expect(200)).body;
    const input = {
      templateId: w.templateId,
      title: prep.title,
      status: 'DRAFT',
      storeIds: [w.store],
      excluded: m.excluded,
      variants: m.variants,
      images: prep.images.map((i: { upload: { id: string } }) => ({ uploadId: i.upload.id, alt: '' })),
      descriptionHtml: prep.descriptionHtml,
      source: prep.source,
    };
    await w.user.post('/api/listings').send(input).expect(201);
    expect(await ctx.app.get(PublishRunner).drain()).toBe(1);
    const l = await ctx.prisma.listing.findFirstOrThrow();
    expect(l).toMatchObject({ sourcePlatform: 'LIST_IDEAS', sourceStoreId: 0, sourceProductId: '123456' });
    const product = ctx.catalog.product('store-a.myshopify.com', l.id)!;
    expect(product.reviews).toHaveLength(10);
    expect(JSON.parse(product.metafields['mc_reviews.list']!)).toHaveLength(10);
    expect(product.reviews.every((review) => review.fields.some((field) => field.key === 'verified_buyer' && field.value === 'false'))).toBe(true);

    // Chạy lại cùng lượt đăng upsert đúng 10 review, không tạo trùng.
    const target = await ctx.prisma.listingTarget.findFirstOrThrow({ where: { listingId: l.id } });
    await ctx.prisma.listingTarget.update({ where: { id: target.id }, data: { status: 'QUEUED' } });
    expect(await ctx.app.get(PublishRunner).drain()).toBe(1);
    expect(product.reviews).toHaveLength(10);
    await w.user.post('/api/listings').send({ ...input, source: { platform: 'LIST_IDEAS', storeId: 5, productId: '123456' } }).expect(400);
    await w.user.post('/api/listings').send({ ...input, source: { platform: 'LIST_IDEAS', storeId: 0, productId: '999' } }).expect(400);
    const again = (await w.user.post('/api/listings/preview').send(input).expect(200)).body;
    expect(again.checks.some((c: { id: string }) => c.id.startsWith('dup-'))).toBe(true);
    expect((await w.user.post('/api/ideas/products/0/123456/prepare').expect(200)).body.published).toHaveLength(1);
  });

  it('đăng hàng loạt: lô trộn Marketplace + Shopify, chuẩn bị nền rồi đăng', async () => {
    const w = await world();
    const cfg = { templateId: w.templateId, storeIds: [w.store], status: 'DRAFT', descriptionSource: 'TIKTOK' };
    const r = (await w.user.post('/api/listing-batches/review').send({ ...cfg, storeId: 0, productId: '123456' }).expect(200)).body;
    expect(r).toMatchObject({ storeId: 0, productId: '123456', errors: 0, imageCount: 2, priceMin: 22, priceMax: 22 });
    const b = (
      await w.user
        .post('/api/listing-batches')
        .send({ ...cfg, items: [{ storeId: 0, productId: '123456', title: 'Funny Calendar 2027' }, { storeId: 0, productId: '9001', title: 'Mama Tee' }] })
        .expect(201)
    ).body.batch;
    expect(b.items).toHaveLength(2);
    await w.user.post('/api/listing-batches').send({ ...cfg, items: [{ storeId: 0, productId: '404', title: 'x' }] }).expect(400);
    expect(await ctx.app.get(BatchRunner).drain()).toBe(2);
    expect(await ctx.app.get(PublishRunner).drain()).toBe(2);
    const rows = await ctx.prisma.listing.findMany({ orderBy: { title: 'asc' } });
    expect(rows.map((x) => [x.title, x.sourcePlatform, x.sourceProductId])).toEqual([
      ['Funny Calendar 2027', 'LIST_IDEAS', '123456'],
      ['Mama Tee', 'LIST_IDEAS', '9001'],
    ]);
  });
});

describe('Chuẩn bị đăng cùng lúc', () => {
  it('hai lượt chuẩn bị song song không lỗi trùng ảnh', async () => {
    const w = await world();
    const [a, b] = await Promise.all([w.user.post('/api/ideas/products/0/123456/prepare').expect(200), w.user.post('/api/ideas/products/0/123456/prepare').expect(200)]);
    expect(a.body.warnings.filter((x: string) => x.startsWith('Ảnh'))).toEqual([]);
    expect(b.body.warnings.filter((x: string) => x.startsWith('Ảnh'))).toEqual([]);
    expect(a.body.images).toHaveLength(2);
    expect(b.body.images).toHaveLength(2);
  });
});
