import type TestAgent from 'supertest/lib/agent.js';
import { BatchRunner } from '../src/batches/batch-runner.js';
import { IdeasService } from '../src/ideas/ideas.service.js';
import { PublishRunner } from '../src/listings/publish-runner.js';
import { ShopifyUserError } from '../src/listings/shopify-catalog.js';
import { createTestApp, createUser, loginAs, resetDb, type TestContext } from './helpers.js';

type Agent = TestAgent;
let ctx: TestContext;
let publish: PublishRunner;
let prepare: BatchRunner;

beforeAll(async () => {
  ctx = await createTestApp();
  publish = ctx.app.get(PublishRunner);
  prepare = ctx.app.get(BatchRunner);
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

const CDN = 'https://p16-oec-general-useast5.ttcdn-us.com/tos/';

interface World {
  admin: Agent;
  user: Agent;
  user2: Agent;
  storeA: string;
  storeB: string;
  templateId: string;
  ideas: { storeId: number; productId: string }[];
}

/** 4 sản phẩm TikTok có ảnh trên CDN; sản phẩm thứ 4 ảnh lỗi (link ngoài CDN). */
async function world(): Promise<World> {
  await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
  const u = await createUser(ctx.prisma, { email: 'u@x.com', name: 'Nhân viên' });
  await createUser(ctx.prisma, { email: 'u2@x.com' });
  const admin = await loginAs(ctx.app, 'admin@x.com');
  const user = await loginAs(ctx.app, 'u@x.com');
  const user2 = await loginAs(ctx.app, 'u2@x.com');
  const storeBody = (d: string) => ({ name: d.toUpperCase(), domain: `${d}.myshopify.com`, clientId: 'cid', clientSecret: 'secret' });
  const storeA = (await admin.post('/api/stores').send(storeBody('store-a')).expect(201)).body.store.id;
  const storeB = (await admin.post('/api/stores').send(storeBody('store-b')).expect(201)).body.store.id;
  await admin.put(`/api/stores/${storeA}/members`).send({ userIds: [u.id] }).expect(200);
  const { body } = await admin.get('/api/templates/presets/shirt').expect(200);
  const t = await admin.post('/api/templates').send({ name: 'Áo thun', code: 'TS', kind: 'Áo', config: body.config }).expect(201);

  ctx.feline.reset(4);
  for (const [i, p] of ctx.feline.products.entries()) {
    p.title = `[MADE IN US] Mama Hoodie ${i}`;
    const colors = i % 2 ? ['Black', 'White'] : ['Navy'];
    ctx.feline.details.set(p.product_id, {
      title: p.title,
      images: i === 3 ? ['https://cdn.example/x.jpg'] : [`${CDN}p${i}-main.jpeg?t=1`],
      options: [{ name: 'Color', values: colors }, { name: 'Size', values: ['Hoodie - S', 'Hoodie - M'] }],
      variants: colors.flatMap((c) => ['Hoodie - S', 'Hoodie - M'].map((s) => ({ sku_id: `${c}${s}`, sku: null, options: { Color: c, Size: s }, price: 30, compare_at_price: null, inventory: 1, image: i === 3 ? null : `${CDN}p${i}-${c}.jpeg?t=2`, sold_30d: 1 }))),
    });
  }
  await admin.post('/api/ideas/sync').expect(202);
  await ctx.app.get(IdeasService).waitSync();
  return { admin, user, user2, storeA, storeB, templateId: t.body.template.id, ideas: ctx.feline.products.map((p) => ({ storeId: p.store_id, productId: p.product_id })) };
}

const settings = (w: World, over: Record<string, unknown> = {}) => ({ templateId: w.templateId, storeIds: [w.storeA], status: 'DRAFT', descriptionSource: 'TIKTOK', ...over });

describe('Xem lại lô đăng', () => {
  it('mỗi dòng: tên đã làm sạch, biến thể sau khi khớp, số ảnh, kiểm tra; không tải ảnh, không tạo gì', async () => {
    const w = await world();
    const r = (await w.user.post('/api/listing-batches/review').send({ ...settings(w), ...w.ideas[1] }).expect(200)).body;
    expect(r).toMatchObject({ title: 'Mama Hoodie 1', originalTitle: '[MADE IN US] Mama Hoodie 1', imageCount: 3, variantCount: 4, templateVariantCount: 68, errors: 0, duplicate: [] });
    expect(r.checks.every((c: { level: string }) => c.level !== 'ok')).toBe(true);
    expect(ctx.images.calls).toEqual([]);
    expect(await ctx.prisma.upload.count()).toBe(0);
    expect(await ctx.prisma.listing.count()).toBe(0);

    // Tên sửa tay có từ khoá cấm → lỗi
    await w.admin.post('/api/keywords').send({ text: 'mickey', group: 'Thương hiệu', level: 'BLOCK' }).expect(201);
    const bad = (await w.user.post('/api/listing-batches/review').send({ ...settings(w), ...w.ideas[1], title: 'Mickey Hoodie' }).expect(200)).body;
    expect(bad.errors).toBeGreaterThan(0);

    // Chưa chọn store, store không được gán
    await w.user.post('/api/listing-batches/review').send({ ...settings(w, { storeIds: [] }), ...w.ideas[1] }).expect(400);
    await w.user.post('/api/listing-batches/review').send({ ...settings(w, { storeIds: [w.storeB] }), ...w.ideas[1] }).expect(400);
  });
});

describe('Tự nhận diện template', () => {
  /** Lô trộn: 2 áo (template áo), 1 cốc (template cốc), 1 sản phẩm không rõ loại. */
  async function mixed(w: World) {
    const { body } = await w.admin.get('/api/templates/presets/mug').expect(200);
    const mug = (await w.admin.post('/api/templates').send({ name: 'Cốc sứ', code: 'MG', kind: 'Cốc', config: body.config }).expect(201)).body.template.id;
    const [, , cup, odd] = w.ideas;
    ctx.feline.details.set(cup!.productId, {
      title: 'Funny Coffee Mug, Humor Gift',
      images: [`${CDN}cup.jpeg`],
      options: [{ name: 'Design', values: ['1', '2'] }, { name: 'Size', values: ['11oz', '15oz'] }],
      variants: ['1', '2'].flatMap((d) => ['11oz', '15oz'].map((z) => ({ sku_id: d + z, sku: null, options: { Design: d, Size: z }, price: 18, compare_at_price: null, inventory: 1, image: null, sold_30d: 1 }))),
    });
    ctx.feline.details.set(odd!.productId, {
      title: 'Movie Poster Wall Art',
      images: [`${CDN}odd.jpeg`],
      options: [{ name: 'Size', values: ['12x18', '24x36'] }],
      variants: ['12x18', '24x36'].map((z) => ({ sku_id: z, sku: null, options: { Size: z }, price: 20, compare_at_price: null, inventory: 1, image: null, sold_30d: 1 })),
    });
    for (const i of [cup!, odd!]) await w.user.post(`/api/ideas/products/${i.storeId}/${i.productId}/refresh`).expect(200);
    return mug as string;
  }

  it('gợi ý từng sản phẩm: áo → template áo, cốc → template cốc (bỏ qua option Design), poster → chọn tay', async () => {
    const w = await world();
    const mug = await mixed(w);
    const auto = { storeIds: [w.storeA], status: 'DRAFT', descriptionSource: 'TIKTOK' };

    const s0 = (await w.user.get(`/api/ideas/products/${w.ideas[0]!.storeId}/${w.ideas[0]!.productId}/suggest`).expect(200)).body;
    expect(s0).toMatchObject({ templateId: w.templateId, confidence: 'high' });
    expect(s0.candidates[0].reasons[0]).toContain('Khớp 2/2 biến thể TikTok');

    const r0 = (await w.user.post('/api/listing-batches/review').send({ ...auto, ...w.ideas[0] }).expect(200)).body;
    expect(r0).toMatchObject({ templateId: w.templateId, suggestion: { confidence: 'high' }, variantCount: 2, errors: 0 });
    const r2 = (await w.user.post('/api/listing-batches/review').send({ ...auto, ...w.ideas[2] }).expect(200)).body;
    // Template cốc có màu mà TikTok không có: gợi ý đúng template nhưng bắt xác nhận
    expect(r2).toMatchObject({ templateId: mug, suggestion: { confidence: 'medium', templateId: mug } });
    expect(r2.suggestion.summary).toContain('Template có Màu nhưng sản phẩm TikTok không có');
    const r3 = (await w.user.post('/api/listing-batches/review').send({ ...auto, ...w.ideas[3] }).expect(200)).body;
    expect(r3).toMatchObject({ templateId: null, suggestion: { templateId: null, confidence: 'low' }, variantCount: 0 });

    // Chọn tay cho dòng đó: xem lại theo template đã chọn, vẫn trả gợi ý
    const r3m = (await w.user.post('/api/listing-batches/review').send({ ...auto, ...w.ideas[3], templateId: mug }).expect(200)).body;
    expect(r3m).toMatchObject({ templateId: mug, suggestion: { templateId: null } });
  });

  it('lô trộn template: mỗi sản phẩm đăng theo template riêng; thiếu template thì từ chối', async () => {
    const w = await world();
    const mug = await mixed(w);
    const auto = { storeIds: [w.storeA], status: 'DRAFT', descriptionSource: 'TIKTOK' };
    const items = [
      { ...w.ideas[0], title: 'Áo A', templateId: w.templateId },
      { ...w.ideas[2], title: 'Cốc B', templateId: mug },
    ];
    const bad = await w.user.post('/api/listing-batches').send({ ...auto, items: [...items, { ...w.ideas[3], title: 'Poster' }] }).expect(400);
    expect(bad.body.message[0]).toContain('chưa chọn template');

    const b = (await w.user.post('/api/listing-batches').send({ ...auto, items }).expect(201)).body.batch;
    expect(b.templateId).toBeNull();
    expect(b.templateName).toBe('2 template: TS, MG');
    expect(b.items.map((i: { template: { code: string } }) => i.template.code)).toEqual(['TS', 'MG']);
    expect(await prepare.drain()).toBe(2);
    expect(await publish.drain()).toBe(2);
    const listings = await ctx.prisma.listing.findMany({ where: { batchId: b.id }, orderBy: { title: 'asc' } });
    expect(listings.map((l) => [l.title, l.templateId])).toEqual([['Áo A', w.templateId], ['Cốc B', mug]]);
    // Cốc: 2 dung tích khớp TikTok, màu giữ theo template (TikTok không có màu)
    expect(listings[1]!.variantCount).toBe(4);
  });
});

describe('Tạo và chạy lô đăng', () => {
  it('chuẩn bị nền rồi đăng; sản phẩm lỗi ảnh báo riêng; thử lại sau khi sửa', async () => {
    const w = await world();
    const items = w.ideas.map((i, n) => ({ ...i, title: n === 0 ? 'Tên sửa tay' : `Mama Hoodie ${n}` }));
    const created = (await w.user.post('/api/listing-batches').send({ ...settings(w), items }).expect(201)).body.batch;
    expect(created.counts).toEqual({ total: 4, done: 0, failed: 0, running: 4, finished: false });
    expect(created.items.map((i: { state: string }) => i.state)).toEqual(['pending', 'pending', 'pending', 'pending']);

    expect(await prepare.drain()).toBe(4);
    let v = (await w.user.get(`/api/listing-batches/${created.id}`).expect(200)).body.batch;
    expect(v.items.map((i: { state: string }) => i.state)).toEqual(['publishing', 'publishing', 'publishing', 'failed']);
    expect(v.items[3].error).toContain('Không tải được ảnh nào');

    expect(await publish.drain()).toBe(3);
    v = (await w.user.get(`/api/listing-batches/${created.id}`).expect(200)).body.batch;
    expect(v.counts).toEqual({ total: 4, done: 3, failed: 1, running: 0, finished: true });
    expect(v.items[0]).toMatchObject({ title: 'Tên sửa tay', state: 'done', variantCount: 2, targets: [{ storeName: 'STORE-A', status: 'SUCCEEDED' }] });
    expect(v.items[0].image).toMatch(/^\/api\/uploads\//);
    await w.user.get(v.items[0].image).expect(200);
    expect(v.items[3].image).toBe('https://cdn.example/3.jpg');

    // Lượt đăng mang batchId và nguồn TikTok, Draft, mô tả TikTok
    const listings = await ctx.prisma.listing.findMany({ where: { batchId: created.id } });
    expect(listings).toHaveLength(3);
    expect(listings.every((l) => l.status === 'DRAFT' && l.sourcePlatform === 'TIKTOK')).toBe(true);
    const products = [...ctx.catalog.products.values()];
    expect(products.every((p) => String(p.input.descriptionHtml).includes('Áo thêu'))).toBe(true);
    // Sản phẩm 1 có Black/White → 3 media (chính + 2 ảnh màu); sản phẩm một màu chỉ ảnh chính
    expect(products.map((p) => p.media.length).sort((a, b) => a - b)).toEqual([1, 1, 3]);

    // Lịch sử lọc theo lô; Ideas hiện đã đăng
    const hist = (await w.user.get(`/api/listings?batchId=${created.id}`).expect(200)).body;
    expect(hist.listings).toHaveLength(3);
    const ideaList = (await w.user.get('/api/ideas/products?perPage=10').expect(200)).body.data;
    expect(ideaList.filter((p: { published: unknown }) => p.published)).toHaveLength(3);

    // Sửa ảnh rồi thử lại: chỉ sản phẩm lỗi chạy lại
    ctx.feline.details.set(w.ideas[3]!.productId, { ...ctx.feline.details.get(w.ideas[3]!.productId), images: [`${CDN}fixed.jpeg`] });
    await w.user.post(`/api/ideas/products/${w.ideas[3]!.storeId}/${w.ideas[3]!.productId}/refresh`).expect(200);
    const r = (await w.user.post(`/api/listing-batches/${created.id}/retry`).expect(200)).body;
    expect(r.retried).toEqual({ prepare: 1, publish: 0 });
    expect(await prepare.drain()).toBe(1);
    expect(await publish.drain()).toBe(1);
    v = (await w.user.get(`/api/listing-batches/${created.id}`).expect(200)).body.batch;
    expect(v.counts).toMatchObject({ done: 4, failed: 0, finished: true });
    await w.user.post(`/api/listing-batches/${created.id}/retry`).expect(400);

    // Đăng lỗi trên Shopify → thử lại đăng lại store lỗi
    const list = (await w.user.get('/api/listing-batches').expect(200)).body.batches;
    expect(list).toEqual([expect.objectContaining({ id: created.id, total: 4, createdBy: 'Nhân viên', counts: expect.objectContaining({ done: 4 }) })]);
  });

  it('giá: mặc định giá TikTok (lưu theo lô), có quy tắc điều chỉnh; chọn giá template thì theo template', async () => {
    const w = await world();
    const row = (await w.user.post('/api/listing-batches/review').send({ ...settings(w), ...w.ideas[0] }).expect(200)).body;
    expect(row).toMatchObject({ priceMin: 30, priceMax: 30, pricing: { source: 'TIKTOK', priced: 2, unpriced: 0 } });
    const tplRow = (await w.user.post('/api/listing-batches/review').send({ ...settings(w, { priceSource: 'TEMPLATE' }), ...w.ideas[0] }).expect(200)).body;
    expect(tplRow.pricing.source).toBe('TEMPLATE');
    expect(tplRow.priceMin).not.toBe(30);

    const rule = { mode: 'amount', value: 5, round99: true };
    const b = (await w.user.post('/api/listing-batches').send({ ...settings(w, { priceRule: rule }), items: [{ ...w.ideas[0], title: 'Giá TikTok' }] }).expect(201)).body.batch;
    expect(b).toMatchObject({ priceSource: 'TIKTOK', priceRule: rule });
    const t = (await w.user.post('/api/listing-batches').send({ ...settings(w, { priceSource: 'TEMPLATE' }), items: [{ ...w.ideas[1], title: 'Giá template' }] }).expect(201)).body.batch;
    await prepare.drain();
    await publish.drain();
    const [a] = await ctx.prisma.listing.findMany({ where: { batchId: b.id } });
    expect([a!.priceMin, a!.priceMax]).toEqual([35.99, 35.99]);
    const [c] = await ctx.prisma.listing.findMany({ where: { batchId: t.id } });
    expect(c!.priceMin).toBe(tplRow.priceMin);
  });

  it('lỗi đăng trên Shopify được thử lại từ lô', async () => {
    const w = await world();
    const created = (await w.admin.post('/api/listing-batches').send({ ...settings(w), items: [{ ...w.ideas[0], title: 'A' }] }).expect(201)).body.batch;
    await prepare.drain();
    ctx.catalog.failOnce.set('productSet', new ShopifyUserError('Lỗi tạm thời của Shopify'));
    await publish.drain();
    let v = (await w.admin.get(`/api/listing-batches/${created.id}`).expect(200)).body.batch;
    expect(v.items[0].state).toBe('publish_failed');
    const r = (await w.admin.post(`/api/listing-batches/${created.id}/retry`).expect(200)).body;
    expect(r.retried).toEqual({ prepare: 0, publish: 1 });
    await publish.drain();
    v = (await w.admin.get(`/api/listing-batches/${created.id}`).expect(200)).body.batch;
    expect(v.items[0].state).toBe('done');
  });

  it('kiểm tra đầu vào và quyền', async () => {
    const w = await world();
    const one = [{ ...w.ideas[0], title: 'A' }];
    await w.user.post('/api/listing-batches').send({ ...settings(w, { storeIds: [w.storeB] }), items: one }).expect(400);
    await w.user.post('/api/listing-batches').send({ ...settings(w), items: [...one, ...one] }).expect(400);
    await w.user.post('/api/listing-batches').send({ ...settings(w), items: [{ storeId: 523, productId: '999', title: 'X' }] }).expect(400);
    await w.user.post('/api/listing-batches').send({ ...settings(w), items: [] }).expect(400);
    const many = Array.from({ length: 51 }, (_, i) => ({ storeId: 523, productId: String(i), title: 'X' }));
    const r = await w.user.post('/api/listing-batches').send({ ...settings(w), items: many }).expect(400);
    expect(r.body.message[0]).toContain('Tối đa 50');

    const b = (await w.user.post('/api/listing-batches').send({ ...settings(w), items: one }).expect(201)).body.batch;
    await w.user2.get(`/api/listing-batches/${b.id}`).expect(404);
    await w.user2.post(`/api/listing-batches/${b.id}/retry`).expect(404);
    expect((await w.user2.get('/api/listing-batches').expect(200)).body.batches).toEqual([]);
    await w.admin.get(`/api/listing-batches/${b.id}`).expect(200);
  });
});
