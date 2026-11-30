import type TestAgent from 'supertest/lib/agent.js';
import { IdeasService } from '../src/ideas/ideas.service.js';
import { PublishRunner } from '../src/listings/publish-runner.js';
import { createTestApp, createUser, loginAs, resetDb, type TestContext } from './helpers.js';

type Agent = TestAgent;
let ctx: TestContext;
let runner: PublishRunner;

beforeAll(async () => {
  ctx = await createTestApp();
  runner = ctx.app.get(PublishRunner);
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

const CDN = 'https://p16-oec-general-useast5.ttcdn-us.com/tos-useast5-i/';
const url = (name: string, sig = 'a') => `${CDN}${name}~tplv-origin-jpeg.jpeg?t=${sig}&shp=1`;

interface World {
  admin: Agent;
  user: Agent;
  user2: Agent;
  storeA: string;
  storeB: string;
  templateId: string;
  idea: { storeId: number; productId: string };
}

/** Một sản phẩm TikTok kiểu dữ liệu thật: tiền tố [MADE IN US], Size gộp kiểu áo, ảnh theo màu, SKU trùng. */
async function world(): Promise<World> {
  await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
  const u = await createUser(ctx.prisma, { email: 'u@x.com', name: 'Nhân viên' });
  await createUser(ctx.prisma, { email: 'u2@x.com', name: 'Nhân viên 2' });
  const admin = await loginAs(ctx.app, 'admin@x.com');
  const user = await loginAs(ctx.app, 'u@x.com');
  const user2 = await loginAs(ctx.app, 'u2@x.com');
  const storeBody = (d: string) => ({ name: d.toUpperCase(), domain: `${d}.myshopify.com`, clientId: 'cid', clientSecret: 'secret' });
  const storeA = (await admin.post('/api/stores').send(storeBody('store-a')).expect(201)).body.store.id;
  const storeB = (await admin.post('/api/stores').send(storeBody('store-b')).expect(201)).body.store.id;
  await admin.put(`/api/stores/${storeA}/members`).send({ userIds: [u.id] }).expect(200);
  const { body } = await admin.get('/api/templates/presets/shirt').expect(200);
  const t = await admin.post('/api/templates').send({ name: 'Áo thun', code: 'TS', kind: 'Áo', config: body.config }).expect(201);

  ctx.feline.reset(3);
  const p = ctx.feline.products[0]!;
  p.title = '[MADE IN US] Custom Mama Embroidered Hoodie';
  const colors = ['Black', 'White', 'Dark Chocolate'];
  const sizes = ['Hoodie - S', 'Hoodie - M', 'Hoodie - XXL'];
  ctx.feline.details.set(p.product_id, {
    title: p.title,
    images: [url('main1'), url('main2'), url('Black', 'other-signature')],
    options: [{ name: 'Color', values: colors }, { name: 'Size', values: sizes }],
    variants: colors.flatMap((c) => sizes.map((s) => ({ sku_id: `${c}${s}`, sku: 'C009', options: { Color: c, Size: s }, price: 37, compare_at_price: null, inventory: 5, image: url(c.replace(' ', '')), sold_30d: 1 }))),
  });
  await admin.post('/api/ideas/sync').expect(202);
  await ctx.app.get(IdeasService).waitSync();
  return { admin, user, user2, storeA, storeB, templateId: t.body.template.id, idea: { storeId: p.store_id, productId: p.product_id } };
}

const ideaPath = (w: World) => `/api/ideas/products/${w.idea.storeId}/${w.idea.productId}`;

async function prepare(w: World, agent: Agent = w.user) {
  return (await agent.post(`${ideaPath(w)}/prepare`).expect(200)).body;
}

async function listingBody(w: World, agent: Agent = w.user, over: Record<string, unknown> = {}) {
  const p = await prepare(w, agent);
  const m = (await agent.post(`${ideaPath(w)}/match`).send({ templateId: w.templateId }).expect(200)).body;
  return {
    templateId: w.templateId,
    title: p.title,
    status: 'DRAFT',
    storeIds: [w.storeA],
    excluded: m.excluded,
    variants: m.variants,
    images: p.images.map((i: { upload: { id: string }; tiktokValue: string | null }) => ({ uploadId: i.upload.id, ...(i.tiktokValue && m.imageOptions[i.tiktokValue] ? m.imageOptions[i.tiktokValue] : {}) })),
    descriptionHtml: p.descriptionHtml,
    source: p.source,
    ...over,
  };
}

describe('Chuẩn bị đăng từ Ideas', () => {
  it('làm sạch tên, mô tả; tải ảnh TikTok về Macor (bỏ trùng, gắn màu); mở lại không sinh bản ghi ảnh mới', async () => {
    const w = await world();
    const p = await prepare(w);
    expect(p.title).toBe('Custom Mama Embroidered Hoodie');
    expect(p.source).toEqual({ platform: 'TIKTOK', ...w.idea });
    expect(p.descriptionHtml).not.toMatch(/script|onclick|style=|javascript/);
    // 2 ảnh chung + ảnh Black (trùng ảnh chung thứ 3, khác chữ ký) + White + Dark Chocolate
    expect(p.images.map((i: { tiktokValue: string | null }) => i.tiktokValue)).toEqual([null, null, 'Black', 'White', 'Dark Chocolate']);
    expect(p.images[0].upload).toMatchObject({ mimeType: 'image/png', width: 32, height: 32 });
    expect(p.images[0].upload.filename).toBe('Custom-Mama-Embroidered-Hoodie-1.png');
    expect(p.warnings).toEqual([]);
    expect(p.idea).toMatchObject({ skuCount: 9, priceMin: 37 });
    // Ảnh đọc được qua API như ảnh tải tay
    await w.user.get(p.images[0].upload.url).expect(200);

    const count = await ctx.prisma.upload.count();
    expect(count).toBe(5);
    const fetched = ctx.images.calls.length;
    const again = await prepare(w);
    expect(await ctx.prisma.upload.count()).toBe(5);
    // Ảnh đã tải thì không tải lại từ TikTok
    expect(ctx.images.calls.length).toBe(fetched);
    // Người khác mở cùng sản phẩm: có bản ghi ảnh riêng, vẫn không tải lại
    await prepare(w, w.user2);
    expect(ctx.images.calls.length).toBe(fetched);
    expect(await ctx.prisma.upload.count()).toBe(10);
    expect(await ctx.prisma.ideaImage.count()).toBe(5);
    expect(again.images.map((i: { upload: { id: string } }) => i.upload.id)).toEqual(p.images.map((i: { upload: { id: string } }) => i.upload.id));
  });

  it('ảnh lỗi (link hết hạn) được báo riêng, ảnh khác vẫn dùng được', async () => {
    const w = await world();
    ctx.images.fail.add('main2');
    const p = await prepare(w);
    expect(p.images).toHaveLength(4);
    expect(p.warnings).toEqual([expect.stringContaining('Ảnh 2: CDN trả 403')]);
  });

  it('khớp template: bỏ màu/kiểu/size TikTok không có, báo màu template thiếu, gán ảnh theo màu', async () => {
    const w = await world();
    const m = (await w.user.post(`${ideaPath(w)}/match`).send({ templateId: w.templateId }).expect(200)).body;
    expect(m.excluded).toEqual({ style: ['Unisex Tee', "Women's Tee"], color: ['Navy', 'Sport Grey'], size: ['L', 'XL', '3XL'] });
    expect(m.variantCount).toBe(1 * 2 * 3);
    expect(m.templateVariantCount).toBe(68);
    expect(m.tiktokUnmatched).toEqual([{ name: 'Color', values: ['Dark Chocolate'] }]);
    expect(m.imageOptions).toEqual({ Black: { optionKey: 'color', optionValue: 'Black' }, White: { optionKey: 'color', optionValue: 'White' } });
    await w.user.post(`${ideaPath(w)}/match`).send({}).expect(400);
    await w.user.post(`/api/ideas/products/${w.idea.storeId}/999/match`).send({ templateId: w.templateId }).expect(404);
  });

  it('giá trị option TikTok dạng số (Design 1, 2) vẫn xem và khớp được', async () => {
    const w = await world();
    const q = ctx.feline.products[1]!;
    // Dữ liệu thật từ Feline có số ở chỗ kiểu khai báo là chuỗi.
    const numeric: unknown = {
      title: 'Tumbler',
      images: [url('t1')],
      options: [{ name: 'Design', values: [1, 2] }, { name: 'Color', values: ['Black'] }],
      variants: [1, 2].map((d) => ({ sku_id: `d${d}`, sku: null, options: { Design: d, Color: 'Black' }, price: 20, compare_at_price: null, inventory: 1, image: null, sold_30d: 0 })),
    };
    ctx.feline.details.set(q.product_id, numeric as Parameters<typeof ctx.feline.details.set>[1]);
    const path = `/api/ideas/products/${q.store_id}/${q.product_id}`;
    const d = (await w.user.get(path).expect(200)).body.product;
    expect(d.options[0].values).toEqual(['1', '2']);
    const m = (await w.user.post(`${path}/match`).send({ templateId: w.templateId }).expect(200)).body;
    expect(m.tiktokUnmatched).toEqual([{ name: 'Design', values: ['1', '2'] }]);
  });
});

describe('Đăng sản phẩm từ Ideas', () => {
  it('đăng với mô tả TikTok, ghi nguồn; Ideas hiện “Đã đăng”; đăng lại cùng store thì cảnh báo', async () => {
    const w = await world();
    const body = await listingBody(w);
    const preview = (await w.user.post('/api/listings/preview').send(body).expect(200)).body;
    expect(preview.summary.variantCount).toBe(6);
    expect(preview.content.descriptionHtml).toContain('Áo thêu');
    expect(preview.checks.some((c: { id: string }) => c.id.startsWith('dup-'))).toBe(false);

    const created = (await w.user.post('/api/listings').send(body).expect(201)).body.listing;
    expect(await runner.drain()).toBe(1);
    const row = await ctx.prisma.listing.findUniqueOrThrow({ where: { id: created.id } });
    expect(row).toMatchObject({ sourcePlatform: 'TIKTOK', sourceStoreId: w.idea.storeId, sourceProductId: w.idea.productId });
    const product = [...ctx.catalog.products.values()][0]!;
    expect(product.input.descriptionHtml).toContain('Áo thêu');
    expect(product.input.title).toBe('Custom Mama Embroidered Hoodie');
    expect(product.media).toHaveLength(5);

    const view = (await w.user.get(`/api/listings/${created.id}`).expect(200)).body.listing;
    expect(view.source).toEqual({ platform: 'TIKTOK', ...w.idea });

    const list = (await w.user.get('/api/ideas/products?perPage=10').expect(200)).body.data;
    const item = list.find((x: { productId: string }) => x.productId === w.idea.productId);
    expect(item.published).toMatchObject({ listings: 1, stores: ['STORE-A'], running: false });
    expect(list.filter((x: { published: unknown }) => x.published).length).toBe(1);

    const detail = (await w.user.get(ideaPath(w)).expect(200)).body;
    expect(detail.listings).toEqual([expect.objectContaining({ id: created.id, title: 'Custom Mama Embroidered Hoodie', createdBy: 'Nhân viên', targets: [{ storeName: 'STORE-A', status: 'SUCCEEDED', shopStatus: 'DRAFT' }] })]);

    // Đăng lại lên cùng store: cảnh báo, không chặn
    const again = (await w.user.post('/api/listings/preview').send(body).expect(200)).body;
    const dup = again.checks.find((c: { id: string }) => c.id.startsWith('dup-'));
    expect(dup).toMatchObject({ level: 'warning' });
    expect(dup.message).toContain('STORE-A: sản phẩm TikTok này đã đăng ngày');
    await w.user.post('/api/listings').send(body).expect(201);
    // Sửa chính lượt đăng đó thì không tự cảnh báo trùng với mình
    const edit = (await w.user.post('/api/listings/preview').send({ ...body, listingId: created.id }).expect(200)).body;
    expect(edit.checks.filter((c: { id: string }) => c.id.startsWith('dup-'))).toHaveLength(1);
  });

  it('xoá trên Shopify rồi đồng bộ: Ideas không còn "Đã đăng", đăng lại không bị cảnh báo trùng', async () => {
    const w = await world();
    const body = await listingBody(w);
    const created = (await w.user.post('/api/listings').send(body).expect(201)).body.listing;
    await runner.drain();
    ctx.catalog.deleteProduct(ctx.catalog.product('store-a.myshopify.com', created.id)!.id);
    await w.user.post('/api/listings/sync-shop').expect(200);

    const list = (await w.user.get('/api/ideas/products?perPage=10').expect(200)).body.data;
    expect(list.find((x: { productId: string }) => x.productId === w.idea.productId).published).toBeNull();
    expect((await w.user.get(ideaPath(w)).expect(200)).body.listings).toEqual([]);
    const again = (await w.user.post('/api/listings/preview').send(body).expect(200)).body;
    expect(again.checks.find((c: { id: string }) => c.id.startsWith('dup-'))).toBeUndefined();
  });

  it('giá lấy từ TikTok từng biến thể (giữ chênh theo size, giá gạch TikTok); đổi sang giá template; quy tắc điều chỉnh; đăng lên Shopify đúng giá', async () => {
    const w = await world();
    const sizes: Record<string, number> = { 'Hoodie - S': 37, 'Hoodie - M': 38, 'Hoodie - XXL': 41 };
    const cur = ctx.feline.details.get(w.idea.productId)!;
    ctx.feline.details.set(w.idea.productId, {
      ...cur,
      variants: cur.variants!.map((v) => ({ ...v, price: sizes[v.options.Size!]!, compare_at_price: v.options.Size === 'Hoodie - S' ? 49.99 : null })),
    });
    await w.user.post(`${ideaPath(w)}/refresh`).expect(200);

    const m = (await w.user.post(`${ideaPath(w)}/match`).send({ templateId: w.templateId }).expect(200)).body;
    expect(m.pricing).toMatchObject({ source: 'TIKTOK', priced: 6, unpriced: [], merged: 0, min: 37, max: 41 });
    const byKey = new Map(m.variants.map((v: { key: string }) => [v.key, v]));
    // Giá gạch mặc định = giá bán × 1.3 (kể cả khi TikTok không có giá gạch)
    expect(byKey.get('Hoodie / Black / S')).toEqual({ key: 'Hoodie / Black / S', price: 37, compareAtPrice: 48.1, disabled: false });
    expect(byKey.get('Hoodie / White / 2XL')).toEqual({ key: 'Hoodie / White / 2XL', price: 41, compareAtPrice: 53.3, disabled: false });
    // Theo TikTok: có thì dùng; không có thì 0 = không dùng giá gạch của template
    const tk = (await w.user.post(`${ideaPath(w)}/match`).send({ templateId: w.templateId, priceRule: { compare: { mode: 'tiktok' } } }).expect(200)).body;
    const tkKey = new Map(tk.variants.map((v: { key: string }) => [v.key, v]));
    expect(tkKey.get('Hoodie / Black / S')).toMatchObject({ price: 37, compareAtPrice: 49.99 });
    expect(tkKey.get('Hoodie / White / 2XL')).toMatchObject({ price: 41, compareAtPrice: 0 });
    await w.user.post(`${ideaPath(w)}/match`).send({ templateId: w.templateId, priceRule: { compare: { mode: 'multiply', factor: 0.9 } } }).expect(400);

    const t = (await w.user.post(`${ideaPath(w)}/match`).send({ templateId: w.templateId, priceSource: 'TEMPLATE' }).expect(200)).body;
    expect(t.pricing).toMatchObject({ source: 'TEMPLATE', priced: 0 });
    expect(t.variants.every((v: { disabled: boolean }) => v.disabled)).toBe(true);

    const r = (await w.user.post(`${ideaPath(w)}/match`).send({ templateId: w.templateId, priceRule: { mode: 'percent', value: 10, round99: true } }).expect(200)).body;
    expect(r.variants.find((v: { key: string }) => v.key === 'Hoodie / Black / S')).toMatchObject({ price: 40.99, compareAtPrice: 53.99 });
    await w.user.post(`${ideaPath(w)}/match`).send({ templateId: w.templateId, priceRule: { mode: 'percent', value: -95 } }).expect(400);

    // Đăng: Shopify nhận đúng giá TikTok
    const body = await listingBody(w);
    const pv = (await w.user.post('/api/listings/preview').send(body).expect(200)).body;
    expect(pv.summary).toMatchObject({ priceMin: 37, priceMax: 41 });
    const created = (await w.user.post('/api/listings').send(body).expect(201)).body.listing;
    await runner.drain();
    const sent = ctx.catalog.product('store-a.myshopify.com', created.id)!.input.variants as { optionValues: { name: string }[]; price: string; compareAtPrice: string | null }[];
    const v = (color: string, size: string) => sent.find((x) => x.optionValues.some((o) => o.name === color) && x.optionValues.some((o) => o.name === size))!;
    expect([v('Black', 'S').price, v('Black', 'S').compareAtPrice]).toEqual(['37.00', '48.10']);
    expect([v('White', '2XL').price, v('White', '2XL').compareAtPrice]).toEqual(['41.00', '53.30']);
  });

  it('biến thể TikTok không có giá: dùng giá template; template giá 0 thì chặn đăng', async () => {
    const w = await world();
    const cur = ctx.feline.details.get(w.idea.productId)!;
    ctx.feline.details.set(w.idea.productId, { ...cur, variants: cur.variants!.map((v) => ({ ...v, price: v.options.Color === 'White' ? null : 37 })) });
    await w.user.post(`${ideaPath(w)}/refresh`).expect(200);
    const m = (await w.user.post(`${ideaPath(w)}/match`).send({ templateId: w.templateId }).expect(200)).body;
    expect(m.pricing.unpriced.sort()).toEqual(['Hoodie / White / 2XL', 'Hoodie / White / M', 'Hoodie / White / S']);
    const ok = (await w.user.post('/api/listings/preview').send(await listingBody(w)).expect(200)).body;
    expect(ok.errors).toBe(0);
    expect(ok.summary).toMatchObject({ priceMin: 37 });

    // Template để giá 0 (seller tự đặt): biến thể không có giá TikTok bị chặn
    const { body: preset } = await w.admin.get('/api/templates/presets/shirt').expect(200);
    const config = { ...preset.config, groups: preset.config.groups.map((g: object) => ({ ...g, price: 0, compareAtPrice: null })) };
    const zero = (await w.admin.post('/api/templates').send({ name: 'Áo giá 0', code: 'TZ', kind: 'Áo', config }).expect(201)).body.template.id;
    const m0 = (await w.user.post(`${ideaPath(w)}/match`).send({ templateId: zero }).expect(200)).body;
    const p = await prepare(w);
    const bad = (await w.user
      .post('/api/listings/preview')
      .send({ templateId: zero, title: p.title, status: 'DRAFT', storeIds: [w.storeA], excluded: m0.excluded, variants: m0.variants, images: p.images.map((i: { upload: { id: string } }) => ({ uploadId: i.upload.id })), descriptionHtml: null, source: p.source })
      .expect(200)).body;
    expect(bad.checks.find((c: { id: string }) => c.id === 'price-zero')).toMatchObject({ level: 'error' });
    expect(bad.checks.find((c: { id: string }) => c.id === 'price-zero').message).toContain('White');
  });

  it('User không biết sản phẩm đã đăng lên store không được gán (dấu "Đã đăng", trang chi tiết)', async () => {
    const w = await world();
    const body = await listingBody(w, w.admin, { storeIds: [w.storeB] });
    await w.admin.post('/api/listings').send(body).expect(201);
    await runner.drain();

    const seen = async (agent: typeof w.user) => {
      const list = (await agent.get('/api/ideas/products?perPage=10').expect(200)).body.data;
      return { badge: list.find((x: { productId: string }) => x.productId === w.idea.productId).published, detail: (await agent.get(ideaPath(w)).expect(200)).body.listings };
    };
    const asUser = await seen(w.user);
    expect(asUser).toEqual({ badge: null, detail: [] });
    const asAdmin = await seen(w.admin);
    expect(asAdmin.badge).toMatchObject({ listings: 1, stores: ['STORE-B'] });
    expect(asAdmin.detail).toHaveLength(1);

    // User đăng lên store A của mình: chỉ thấy store A, không thấy store B
    await w.user.post('/api/listings').send(await listingBody(w)).expect(201);
    await runner.drain();
    const after = await seen(w.user);
    expect(after.badge).toMatchObject({ listings: 1, stores: ['STORE-A'] });
    expect(after.detail).toHaveLength(1);
    expect(after.detail[0].targets).toEqual([expect.objectContaining({ storeName: 'STORE-A' })]);
  });

  it('sửa lượt đăng không đổi được nguồn; mô tả được làm sạch; đồng nghiệp cùng store thấy lượt đăng nhưng không có link, người khác store không thấy', async () => {
    const w = await world();
    const body = await listingBody(w, w.user, { descriptionHtml: '<p onclick="x()">Mô tả riêng</p><script>bad()</script>' });
    const created = (await w.user.post('/api/listings').send(body).expect(201)).body.listing;
    await runner.drain();
    const product = [...ctx.catalog.products.values()][0]!;
    expect(product.input.descriptionHtml).toBe('<p>Mô tả riêng</p>');

    await w.user.put(`/api/listings/${created.id}`).send({ ...body, source: { platform: 'TIKTOK', storeId: 882, productId: '1' } }).expect(200);
    const row = await ctx.prisma.listing.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.sourceProductId).toBe(w.idea.productId);

    // Không được gán store A: không biết sản phẩm đã đăng lên đó
    expect((await w.user2.get(ideaPath(w)).expect(200)).body.listings).toEqual([]);
    // Cùng store A: thấy lượt đăng của đồng nghiệp nhưng không mở được
    const u2 = await ctx.prisma.user.findUniqueOrThrow({ where: { email: 'u2@x.com' } });
    const u1 = await ctx.prisma.user.findUniqueOrThrow({ where: { email: 'u@x.com' } });
    await w.admin.put(`/api/stores/${w.storeA}/members`).send({ userIds: [u1.id, u2.id] }).expect(200);
    const other = (await w.user2.get(ideaPath(w)).expect(200)).body.listings;
    expect(other).toEqual([expect.objectContaining({ id: null, title: 'Custom Mama Embroidered Hoodie' })]);
    const mine = (await w.admin.get(ideaPath(w)).expect(200)).body.listings;
    expect(mine[0].id).toBe(created.id);
  });

  it('mô tả null dùng mô tả template; nguồn không tồn tại bị từ chối', async () => {
    const w = await world();
    const body = await listingBody(w, w.user, { descriptionHtml: null });
    const preview = (await w.user.post('/api/listings/preview').send(body).expect(200)).body;
    expect(preview.content.descriptionHtml).not.toContain('Áo thêu');
    const r = await w.user.post('/api/listings').send({ ...body, source: { platform: 'TIKTOK', storeId: 523, productId: '42' } }).expect(400);
    expect(r.body.message[0]).toContain('Không tìm thấy sản phẩm gốc');
  });
});
