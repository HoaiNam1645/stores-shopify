import type TestAgent from 'supertest/lib/agent.js';
import { PublishRunner } from '../src/listings/publish-runner.js';
import { ShopifyUserError } from '../src/listings/shopify-catalog.js';
import { png } from './png.js';
import { createTestApp, createUser, loginAs, resetDb, type TestContext } from './helpers.js';

let ctx: TestContext;
let runner: PublishRunner;
type Agent = TestAgent;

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
});

interface World {
  admin: Agent;
  user: Agent;
  userId: string;
  storeA: string;
  storeB: string;
  templateId: string;
}

async function world(): Promise<World> {
  await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN', name: 'Quản trị' });
  const u = await createUser(ctx.prisma, { email: 'u@x.com', name: 'Nhân viên' });
  const admin = await loginAs(ctx.app, 'admin@x.com');
  const user = await loginAs(ctx.app, 'u@x.com');
  const storeBody = (d: string) => ({ name: d.toUpperCase(), domain: `${d}.myshopify.com`, clientId: 'cid', clientSecret: 'secret' });
  const storeA = (await admin.post('/api/stores').send(storeBody('store-a')).expect(201)).body.store.id;
  const storeB = (await admin.post('/api/stores').send(storeBody('store-b')).expect(201)).body.store.id;
  await admin.put(`/api/stores/${storeA}/members`).send({ userIds: [u.id] }).expect(200);
  const { body } = await admin.get('/api/templates/presets/shirt').expect(200);
  const t = await admin.post('/api/templates').send({ name: 'Áo thun', code: 'TS', kind: 'Áo', config: body.config }).expect(201);
  return { admin, user, userId: u.id, storeA, storeB, templateId: t.body.template.id };
}

async function upload(agent: Agent, seed = 1): Promise<string> {
  const r = await agent.post('/api/uploads').attach('file', png(64, 64, seed), `anh ${seed}.png`).expect(201);
  return r.body.upload.id;
}

const baseInput = (w: World, images: string[], over: Record<string, unknown> = {}) => ({
  templateId: w.templateId,
  title: 'Áo thun Gia đình',
  status: 'ACTIVE',
  storeIds: [w.storeA],
  excluded: { style: ['Hoodie'] },
  variants: [],
  images: images.map((uploadId) => ({ uploadId })),
  ...over,
});

describe('Ảnh tải lên', () => {
  it('nhận PNG, đọc kích thước, tên file an toàn; đọc lại đúng nội dung', async () => {
    const w = await world();
    const r = await w.user.post('/api/uploads').attach('file', png(120, 80), 'Ảnh Áo ĐẸP.png').expect(201);
    expect(r.body.upload).toMatchObject({ filename: 'Anh-Ao-DEP.png', mimeType: 'image/png', width: 120, height: 80 });
    const get = await w.user.get(r.body.upload.url).expect(200);
    expect(get.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(get.body as Buffer, png(120, 80))).toBe(0);
  });

  it('từ chối file không phải ảnh dù đổi đuôi .jpg; từ chối ảnh quá 5000px', async () => {
    const w = await world();
    const r = await w.user.post('/api/uploads').attach('file', Buffer.from('%PDF-1.7 fake'), 'menu.jpg').expect(400);
    expect(r.body.message[0]).toContain('không phải ảnh');
    const big = Buffer.from(png(1, 1));
    big.writeUInt32BE(6000, 16); // sửa chiều rộng trong IHDR
    const r2 = await w.user.post('/api/uploads').attach('file', big, 'big.png').expect(400);
    expect(r2.body.message[0]).toContain('6000×1 px');
  });

  it('User không xem được ảnh của người khác; Admin xem được', async () => {
    const w = await world();
    await createUser(ctx.prisma, { email: 'u2@x.com' });
    const u2 = await loginAs(ctx.app, 'u2@x.com');
    const id = await upload(w.user);
    await u2.get(`/api/uploads/${id}`).expect(404);
    await w.admin.get(`/api/uploads/${id}`).expect(200);
  });
});

describe('Xem trước', () => {
  it('đủ biến thể, giá template và giá riêng, kiểm tra trước khi đăng', async () => {
    const w = await world();
    const img = await upload(w.user);
    const r = await w.user
      .post('/api/listings/preview')
      .send(baseInput(w, [img], { variants: [{ key: 'Unisex Tee / Black / S', price: 21, compareAtPrice: null, disabled: false }] }))
      .expect(200);
    expect(r.body.productCode).toBe('0001');
    expect(r.body.summary.variantCount).toBe(24 + 20);
    const v = r.body.variants.find((x: { key: string }) => x.key === 'Unisex Tee / Black / S');
    expect(v).toMatchObject({ templatePrice: 24.99, price: 21, ownPrice: 21, sku: 'TS-0001-UT-BLK-S', excluded: false });
    expect(r.body.variants.find((x: { key: string }) => x.key === 'Hoodie / Black / S').excluded).toBe(true);
    expect(r.body.errors).toBe(0);
    expect(r.body.content.seoTitle).toBe('Áo thun Gia đình | STORE-A');
  });

  it('phần hiện trên store: mô tả đã lọc thẻ nguy hiểm, form cá nhân hoá khi template bật', async () => {
    const w = await world();
    const { body } = await w.admin.get('/api/templates/presets/shirt').expect(200);
    const config = {
      ...body.config,
      content: { ...body.config.content, descriptionHtml: '<p onclick="x()">{{title}}</p><script>alert(1)</script>' },
      defaults: { ...body.config.defaults, vendor: 'Macor', productType: 'T-Shirt' },
      personalization: { enabled: true, title: 'Personalize', fields: [{ id: 'name', label: 'Your name', type: 'text', maxLength: 20 }] },
    };
    const t = await w.admin.post('/api/templates').send({ name: 'Áo in tên', code: 'TSN', kind: 'Áo', config }).expect(201);
    const r = (await w.user.post('/api/listings/preview').send(baseInput(w, [], { templateId: t.body.template.id })).expect(200)).body;
    expect(r.storefront).toMatchObject({ vendor: 'Macor', productType: 'T-Shirt', descriptionHtml: '<p>Áo thun Gia đình</p>' });
    expect(r.storefront.personalization).toMatchObject({ title: 'Personalize', fields: [{ id: 'name', label: 'Your name', type: 'text', maxLength: 20 }] });

    const off = await w.admin.post('/api/templates').send({ name: 'Áo trơn', code: 'TSO', kind: 'Áo', config: { ...config, personalization: { ...config.personalization, enabled: false } } }).expect(201);
    const plain = (await w.user.post('/api/listings/preview').send(baseInput(w, [], { templateId: off.body.template.id })).expect(200)).body;
    expect(plain.storefront.personalization).toBeNull();
  });

  it('chưa có tên, ảnh, store thì báo lỗi đúng chỗ', async () => {
    const w = await world();
    const r = await w.user.post('/api/listings/preview').send(baseInput(w, [], { title: '', storeIds: [] })).expect(200);
    expect(r.body.checks.filter((c: { level: string }) => c.level === 'error').map((c: { id: string }) => c.id)).toEqual(['title', 'images', 'stores']);
  });

  it('User không xem trước với store chưa được cấp', async () => {
    const w = await world();
    const r = await w.user.post('/api/listings/preview').send(baseInput(w, [], { storeIds: [w.storeB] })).expect(400);
    expect(r.body.message[0]).toContain('chưa được cấp quyền');
  });
});

describe('Đăng sản phẩm', () => {
  it('User đăng lên store được gán: chạy đủ 8 bước, đúng biến thể, SKU có mã sản phẩm, đưa lên Online Store', async () => {
    const w = await world();
    const img1 = await upload(w.user, 1);
    const img2 = await upload(w.user, 2);
    const res = await w.user
      .post('/api/listings')
      .send(baseInput(w, [img1, img2], { images: [{ uploadId: img1, optionKey: 'color', optionValue: 'Black' }, { uploadId: img2 }] }))
      .expect(201);
    const l = res.body.listing;
    expect(l).toMatchObject({ productCode: '0001', handle: 'ao-thun-gia-dinh', status: 'ACTIVE', variantCount: 44, createdBy: { name: 'Nhân viên' } });
    expect(l.targets[0]).toMatchObject({ storeName: 'STORE-A', status: 'QUEUED' });

    expect(await runner.drain()).toBe(1);
    const done = (await w.user.get(`/api/listings/${l.id}`).expect(200)).body.listing;
    const t = done.targets[0];
    expect(t.status).toBe('SUCCEEDED');
    expect(t.steps.map((s: { key: string; state: string }) => `${s.key}:${s.state}`)).toEqual([
      'prepare:done',
      'images:done',
      'product:done',
      'media:done',
      'personalize:done',
      'reviews:skipped',
      'collections:skipped',
      'publish:done',
    ]);
    expect(t.adminUrl).toMatch(/^https:\/\/admin\.shopify\.com\/store\/store-a\/products\/\d+$/);
    expect(t.storefrontUrl).toBe('https://store-a.myshopify.com/products/ao-thun-gia-dinh');

    const p = ctx.catalog.product('store-a.myshopify.com', l.id)!;
    const input = p.input as { variants: { inventoryItem: { sku: string }; file?: unknown }[]; productOptions: { values: unknown[] }[]; status: string };
    expect(input.variants).toHaveLength(44);
    expect(input.variants[0]!.inventoryItem.sku).toBe('TS-0001-UT-BLK-S');
    expect(input.variants[0]!.file).toBeDefined();
    expect(input.productOptions[0]!.values).toEqual([{ name: 'Unisex Tee' }, { name: "Women's Tee" }]);
    expect(p.media).toHaveLength(2);
    expect(p.published).toBe(true);
    expect(JSON.parse(p.metafields['macor.personalization']!)).toMatchObject({ enabled: true, template: 'TS' });

    // Lượt sau của cùng template lấy mã 0002.
    const img3 = await upload(w.user, 3);
    const r2 = await w.user.post('/api/listings').send(baseInput(w, [img3], { title: 'Áo thun Đôi' })).expect(201);
    expect(r2.body.listing.productCode).toBe('0002');
  });

  it('còn lỗi thì không tạo lượt đăng; liệt kê đủ lỗi', async () => {
    const w = await world();
    await w.admin.post('/api/keywords').send({ text: 'gia đình', group: 'Khác', level: 'BLOCK' }).expect(201);
    const r = await w.user.post('/api/listings').send(baseInput(w, [])).expect(400);
    expect(r.body.message[0]).toBe('Chưa đăng được, sửa các lỗi sau:');
    expect(r.body.message).toEqual(expect.arrayContaining(['Chưa có ảnh sản phẩm', 'Từ khoá cấm “gia đình” trong tên sản phẩm']));
    expect(await ctx.prisma.listing.count()).toBe(0);
    // Không tốn số thứ tự sản phẩm
    expect((await ctx.prisma.template.findFirstOrThrow()).productSeq).toBe(0);
  });

  it('User không đăng lên store chưa được cấp, không dùng ảnh của người khác, không xem lượt đăng của người khác', async () => {
    const w = await world();
    const adminImg = await upload(w.admin, 9);
    const r1 = await w.user.post('/api/listings').send(baseInput(w, [adminImg])).expect(400);
    expect(r1.body.message[0]).toContain('không thuộc về bạn');
    const img = await upload(w.user);
    await w.user.post('/api/listings').send(baseInput(w, [img], { storeIds: [w.storeB] })).expect(400);
    const mine = (await w.admin.post('/api/listings').send(baseInput(w, [adminImg], { storeIds: [w.storeB] })).expect(201)).body.listing;
    await w.user.get(`/api/listings/${mine.id}`).expect(404);
  });

  it('template lưu trữ thì không đăng được', async () => {
    const w = await world();
    await w.admin.post(`/api/templates/${w.templateId}/archive`).expect(200);
    const img = await upload(w.admin);
    await w.admin.post('/api/listings').send(baseInput(w, [img])).expect(400);
  });
});

describe('Lỗi, thử lại, sửa', () => {
  it('store lỗi giữa chừng: báo đúng bước; thử lại thì cập nhật đúng sản phẩm đó, không tạo trùng', async () => {
    const w = await world();
    const img = await upload(w.admin);
    ctx.catalog.failOnce.set('publish', new ShopifyUserError('Publication is not available'));
    const l = (await w.admin.post('/api/listings').send(baseInput(w, [img], { storeIds: [w.storeA, w.storeB] })).expect(201)).body.listing;
    await runner.drain();
    let v = (await w.admin.get(`/api/listings/${l.id}`)).body.listing;
    const failed = v.targets.find((t: { status: string }) => t.status === 'FAILED');
    expect(v.targets.map((t: { status: string }) => t.status).sort()).toEqual(['FAILED', 'SUCCEEDED']);
    expect(failed.error).toBe('Shopify từ chối: Publication is not available');
    expect(failed.steps.find((s: { key: string }) => s.key === 'publish')).toMatchObject({ state: 'failed', note: 'Shopify từ chối: Publication is not available' });

    // Chỉ thử lại được store lỗi
    const ok = v.targets.find((t: { status: string }) => t.status === 'SUCCEEDED');
    await w.admin.post(`/api/listings/${l.id}/targets/${ok.id}/retry`).send({}).expect(409);
    await w.admin.post(`/api/listings/${l.id}/targets/${failed.id}/retry`).send({}).expect(200);
    await runner.drain();
    v = (await w.admin.get(`/api/listings/${l.id}`)).body.listing;
    expect(v.targets.every((t: { status: string }) => t.status === 'SUCCEEDED')).toBe(true);
    // Mỗi store đúng một sản phẩm cho lượt đăng; store B thử lại dùng lại ảnh, không tải lại
    expect(ctx.catalog.products.size).toBe(2);
    expect(ctx.catalog.product('store-b.myshopify.com', l.id)!.media).toHaveLength(1);
    expect(ctx.catalog.count('productSet')).toBe(3);
    expect(ctx.catalog.count('stageImages')).toBe(2);
  });

  it('sửa sản phẩm: bỏ thêm màu, đổi giá; đăng lại cùng sản phẩm, ảnh dùng lại không tải lại', async () => {
    const w = await world();
    const img = await upload(w.user);
    const l = (await w.user.post('/api/listings').send(baseInput(w, [img])).expect(201)).body.listing;
    await runner.drain();
    expect(ctx.catalog.count('stageImages')).toBe(1);

    const edit = baseInput(w, [img], {
      title: 'Áo thun Gia đình 2027',
      excluded: { style: ['Hoodie'], color: ['Sport Grey'] },
      variants: [{ key: 'Unisex Tee / Black / M', price: 19.5, compareAtPrice: null, disabled: false }],
    });
    const r = await w.user.put(`/api/listings/${l.id}`).send(edit).expect(200);
    expect(r.body.listing.targets[0].status).toBe('QUEUED');
    // Đang chờ đăng thì không sửa tiếp được
    await w.user.put(`/api/listings/${l.id}`).send(edit).expect(409);
    await runner.drain();

    const p = ctx.catalog.product('store-a.myshopify.com', l.id)!;
    const input = p.input as { title: string; handle: string; variants: { optionValues: { name: string }[]; price: string }[] };
    expect(input.title).toBe('Áo thun Gia đình 2027');
    // Giữ handle cũ để không gãy link
    expect(input.handle).toBe('ao-thun-gia-dinh');
    expect(input.variants).toHaveLength(18 + 15);
    expect(input.variants.find((v) => v.optionValues.map((o) => o.name).join(' / ') === 'Unisex Tee / Black / M')!.price).toBe('19.50');
    expect(ctx.catalog.count('stageImages')).toBe(1);
    const v = (await w.user.get(`/api/listings/${l.id}`)).body.listing;
    expect(v.targets[0].steps.find((s: { key: string }) => s.key === 'product').label).toBe('Cập nhật sản phẩm và 33 biến thể');
    expect(v.productCode).toBe('0001');
  });

  it('handle đã có sản phẩm khác trên store: tự dùng handle-2', async () => {
    const w = await world();
    ctx.catalog.foreignHandles.add('ao-thun-gia-dinh');
    const img = await upload(w.admin);
    const l = (await w.admin.post('/api/listings').send(baseInput(w, [img])).expect(201)).body.listing;
    await runner.drain();
    const t = (await w.admin.get(`/api/listings/${l.id}`)).body.listing.targets[0];
    expect(t.status).toBe('SUCCEEDED');
    expect(t.productHandle).toBe('ao-thun-gia-dinh-2');
    expect(t.steps[0].note).toContain('dùng “ao-thun-gia-dinh-2”');
  });

  it('collection có trên store thì gắn; theme thiếu template thì bỏ template và ghi chú', async () => {
    const w = await world();
    const t = await ctx.prisma.template.findUniqueOrThrow({ where: { id: w.templateId } });
    const config = t.config as { defaults: { collections: string[]; themeTemplate: string } };
    config.defaults.collections = ['personalized', 'best-sellers', 'khong-co'];
    ctx.collections.seed('Best', { id: 'gid://shopify/Collection/9', sources: [ctx.collections.source({ rules: [{ id: 'r', field: 'TAG', relation: 'TAGGED_WITH', values: ['x'], valueMatch: 'ANY' }] })] });
    config.defaults.themeTemplate = 'khong-co';
    await ctx.prisma.template.update({ where: { id: t.id }, data: { config } });
    const img = await upload(w.admin);
    const l = (await w.admin.post('/api/listings').send(baseInput(w, [img])).expect(201)).body.listing;
    await runner.drain();
    const target = (await w.admin.get(`/api/listings/${l.id}`)).body.listing.targets[0];
    expect(target.status).toBe('SUCCEEDED');
    expect(target.steps[0].note).toBe('Lưu ý: chưa có collection khong-co; theme không có template product.khong-co, dùng template mặc định');
    const p = ctx.catalog.product('store-a.myshopify.com', l.id)!;
    // Collection tự động không thêm thủ công (Shopify từ chối), chỉ ghi chú
    expect(p.collections).toEqual(['gid://shopify/Collection/1']);
    expect(target.steps.find((s: { key: string }) => s.key === 'collections').note).toBe('1 collection; không khớp điều kiện của best-sellers nên đã thêm tay');
    expect((p.input as { templateSuffix: string | null }).templateSuffix).toBeNull();
  });
});

describe('Lịch sử đăng và xuất CSV', () => {
  function parseCsv(text: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      if (quoted) {
        if (ch === '"' && text[i + 1] === '"') {
          cell += '"';
          i++;
        } else if (ch === '"') quoted = false;
        else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\r' && text[i + 1] === '\n') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
        i++;
      } else cell += ch;
    }
    return rows;
  }

  it('Admin thấy mọi lượt, User chỉ thấy lượt của mình (kể cả khi lọc theo người khác)', async () => {
    const w = await world();
    const ua = await upload(w.user);
    const aa = await upload(w.admin, 7);
    await w.user.post('/api/listings').send(baseInput(w, [ua], { title: 'Áo của nhân viên' })).expect(201);
    await w.admin.post('/api/listings').send(baseInput(w, [aa], { title: 'Áo của admin', storeIds: [w.storeB] })).expect(201);
    const all = (await w.admin.get('/api/listings').expect(200)).body;
    expect(all.listings.map((l: { title: string }) => l.title)).toEqual(['Áo của admin', 'Áo của nhân viên']);
    expect(all.listings[0]).toMatchObject({ state: 'RUNNING', createdBy: { name: 'Quản trị' }, thumbnailUrl: `/api/uploads/${aa}` });
    const adminId = all.listings[0].createdBy.id;
    const mine = (await w.user.get(`/api/listings?createdById=${adminId}`).expect(200)).body;
    expect(mine.listings.map((l: { title: string }) => l.title)).toEqual(['Áo của nhân viên']);
    const facets = (await w.user.get('/api/listings/facets').expect(200)).body;
    expect(facets).toEqual({ stores: [{ id: w.storeA, name: 'STORE-A' }], users: [] });
    expect((await w.admin.get('/api/listings/facets')).body.users).toHaveLength(2);
  });

  it('lọc theo trạng thái, store, tìm không dấu theo tên', async () => {
    const w = await world();
    const img = await upload(w.admin);
    ctx.catalog.failOnce.set('publish', new ShopifyUserError('Lỗi thử'));
    await w.admin.post('/api/listings').send(baseInput(w, [img], { title: 'Áo thun Gia đình' })).expect(201);
    await runner.drain();
    await w.admin.post('/api/listings').send(baseInput(w, [img], { title: 'Áo đôi Tình yêu', storeIds: [w.storeB] })).expect(201);
    await runner.drain();
    const titles = async (q: string) => (await w.admin.get(`/api/listings?${q}`).expect(200)).body.listings.map((l: { title: string }) => l.title);
    expect(await titles('state=failed')).toEqual(['Áo thun Gia đình']);
    expect(await titles('state=succeeded')).toEqual(['Áo đôi Tình yêu']);
    expect(await titles(`storeId=${w.storeB}`)).toEqual(['Áo đôi Tình yêu']);
    expect(await titles(`q=${encodeURIComponent('gia dinh')}`)).toEqual(['Áo thun Gia đình']);
    expect(await titles(`q=${encodeURIComponent('TÌNH YÊU')}`)).toEqual(['Áo đôi Tình yêu']);
    expect(await titles(`from=${new Date(Date.now() + 60_000).toISOString()}`)).toEqual([]);
    await w.admin.get('/api/listings?state=xyz').expect(400);
  });

  it('phân trang theo con trỏ, 50 lượt mỗi trang', async () => {
    const w = await world();
    const img = await upload(w.admin);
    const first = (await w.admin.post('/api/listings').send(baseInput(w, [img])).expect(201)).body.listing;
    const src = await ctx.prisma.listing.findUniqueOrThrow({ where: { id: first.id } });
    const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = src;
    await ctx.prisma.listing.createMany({
      data: Array.from({ length: 52 }, (_, i) => ({ ...rest, config: rest.config as object, input: rest.input as object, title: `Bản ${i}`, createdAt: new Date(Date.now() - (i + 1) * 1000) })),
    });
    const p1 = (await w.admin.get('/api/listings').expect(200)).body;
    expect(p1.listings).toHaveLength(50);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = (await w.admin.get(`/api/listings?cursor=${p1.nextCursor}`).expect(200)).body;
    expect(p2.listings).toHaveLength(3);
    expect(p2.nextCursor).toBeNull();
    const ids = new Set([...p1.listings, ...p2.listings].map((l: { id: string }) => l.id));
    expect(ids.size).toBe(53);
  });

  it('xuất CSV: đúng cột Shopify, ảnh CDN, handle thực tế trên store, trạng thái của lượt đăng', async () => {
    const w = await world();
    ctx.catalog.foreignHandles.add('ao-thun-gia-dinh');
    const i1 = await upload(w.user, 1);
    const i2 = await upload(w.user, 2);
    const l = (await w.user
      .post('/api/listings')
      .send(baseInput(w, [i1, i2], { status: 'DRAFT', excluded: { style: ['Hoodie', "Women's Tee"], color: ['White', 'Navy', 'Sport Grey'] }, images: [{ uploadId: i1, optionKey: 'color', optionValue: 'Black' }, { uploadId: i2 }] }))
      .expect(201)).body.listing;
    await runner.drain();

    const res = await w.user.get(`/api/listings/export.csv?ids=${l.id}`).expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('san-pham-ao-thun-gia-dinh.csv');
    const rows = parseCsv(res.text.replace(/^﻿/, ''));
    const h = rows[0]!;
    const col = (r: string[], name: string) => r[h.indexOf(name)];
    // Unisex × Black × 6 size
    expect(rows).toHaveLength(1 + 6);
    expect(col(rows[1]!, 'URL handle')).toBe('ao-thun-gia-dinh-2');
    expect(col(rows[1]!, 'Status')).toBe('Draft');
    expect(col(rows[1]!, 'SKU')).toBe('TS-0001-UT-BLK-S');
    expect(col(rows[1]!, 'Product image URL')).toMatch(/^https:\/\/cdn\.shopify\.com\//);
    expect(col(rows[2]!, 'Image position')).toBe('2');
    expect(col(rows[3]!, 'Product image URL')).toBe('');
    expect(col(rows[1]!, 'Variant image URL')).toBe(col(rows[1]!, 'Product image URL'));

    // Lượt của người khác: không xuất được
    await createUser(ctx.prisma, { email: 'u2@x.com' });
    const u2 = await loginAs(ctx.app, 'u2@x.com');
    const r2 = await u2.get(`/api/listings/export.csv?ids=${l.id}`).expect(400);
    expect(r2.body.message[0]).toBe('Không có sản phẩm nào để xuất');
    await w.user.get('/api/listings/export.csv?ids=khong-phai-id').expect(400);
  });
});

describe('Đồng bộ với Shopify', () => {
  it('Shopify là nguồn đúng: đổi trạng thái, đổi tên, xoá trên store thì Lịch sử theo đúng; sản phẩm đã xoá ẩn mặc định, không sửa được', async () => {
    const w = await world();
    const img = await upload(w.user);
    const a = (await w.user.post('/api/listings').send(baseInput(w, [img], { title: 'Áo A' })).expect(201)).body.listing.id;
    const b = (await w.user.post('/api/listings').send(baseInput(w, [img], { title: 'Áo B' })).expect(201)).body.listing.id;
    await runner.drain();

    // Vừa đăng xong: trạng thái trên store là trạng thái đã đăng
    let h = (await w.user.get('/api/listings').expect(200)).body.listings;
    expect(h.map((l: { targets: { shopStatus: string }[] }) => l.targets[0]!.shopStatus)).toEqual(['ACTIVE', 'ACTIVE']);

    // Trên Shopify admin: A chuyển Draft và đổi tên; B bị xoá
    const pa = ctx.catalog.product('store-a.myshopify.com', a)!;
    pa.status = 'DRAFT';
    pa.title = 'Áo A (sửa trên Shopify)';
    ctx.catalog.deleteProduct(ctx.catalog.product('store-a.myshopify.com', b)!.id);

    const r = (await w.user.post('/api/listings/sync-shop').expect(200)).body;
    expect(r).toMatchObject({ stores: 1, checked: 2, changed: 2, deleted: 1, failed: [] });

    h = (await w.user.get('/api/listings').expect(200)).body.listings;
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ id: a, title: 'Áo A (sửa trên Shopify)', status: 'DRAFT', targets: [{ shopStatus: 'DRAFT', shopTitle: 'Áo A (sửa trên Shopify)' }] });
    // Lần sửa sau trong Macor dùng trạng thái và tên mới, không ghi đè thay đổi trên Shopify
    const va = (await w.user.get(`/api/listings/${a}`).expect(200)).body.listing;
    expect(va.input).toMatchObject({ status: 'DRAFT', title: 'Áo A (sửa trên Shopify)' });

    const del = (await w.user.get('/api/listings?shop=deleted').expect(200)).body.listings;
    expect(del).toMatchObject([{ id: b, targets: [{ shopStatus: 'DELETED', adminUrl: null }] }]);
    expect((await w.user.get('/api/listings?shop=draft').expect(200)).body.listings.map((l: { id: string }) => l.id)).toEqual([a]);
    expect((await w.user.get('/api/listings?shop=all').expect(200)).body.listings).toHaveLength(2);

    const vb = (await w.user.get(`/api/listings/${b}`).expect(200)).body.listing;
    const edit = await w.user.put(`/api/listings/${b}`).send({ ...vb.input, version: undefined }).expect(400);
    expect(edit.body.message[0]).toContain('đã bị xoá trên STORE-A');

    // Gọi lại ngay: store vừa đồng bộ được bỏ qua (không gọi Shopify liên tục khi mở Lịch sử)
    const calls = ctx.catalog.count('productsState');
    expect((await w.user.post('/api/listings/sync-shop').expect(200)).body.stores).toBe(0);
    expect(ctx.catalog.count('productsState')).toBe(calls);
  });
});

describe('Kho và collection riêng của sản phẩm', () => {
  const S = 'Unisex Tee / Black / S';
  type V = { optionValues: { name: string }[]; inventoryQuantities?: { quantity: number; locationId: string }[]; inventoryItem: { tracked: boolean } };
  const sent = (id: string) => (ctx.catalog.product('store-a.myshopify.com', id)!.input.variants as V[]).filter((v) => v.inventoryQuantities).map((v) => [v.optionValues.map((o) => o.name).join(' / '), v.inventoryQuantities![0]!.quantity] as const);

  it('ghi kho từng biến thể khi đăng; sửa lại chỉ ghi ô đổi số; chọn "ghi lại" thì ghi hết', async () => {
    const w = await world();
    const img = await upload(w.user);
    const inventory = { track: true, oversell: false, quantity: 50 };
    const body = baseInput(w, [img], { inventory, variants: [{ key: S, quantity: 5 }] });
    const pv = await w.user.post('/api/listings/preview').send(body).expect(200);
    expect(pv.body.inventory).toMatchObject({ track: true, total: 43 * 50 + 5, template: { track: false } });
    expect(pv.body.variants.find((v: { key: string }) => v.key === S)).toMatchObject({ templateQuantity: 50, quantity: 5 });

    const id = (await w.user.post('/api/listings').send(body).expect(201)).body.listing.id as string;
    await runner.drain();
    expect(sent(id)).toHaveLength(44);
    expect(sent(id).find(([k]) => k === S)![1]).toBe(5);

    // Đổi tên: không ghi kho, để số đã bán bớt được giữ nguyên.
    await w.user.put(`/api/listings/${id}`).send({ ...body, title: 'Tên mới' }).expect(200);
    await runner.drain();
    expect(sent(id)).toEqual([]);
    const v = (await w.user.get(`/api/listings/${id}`).expect(200)).body.listing;
    expect(v.targets[0].steps.find((s: { key: string }) => s.key === 'product').note).toContain('giữ nguyên');

    // Đổi một ô, bật lại style đã tắt: ghi đúng ô đó và các biến thể mới.
    await w.user.put(`/api/listings/${id}`).send({ ...body, excluded: {}, variants: [{ key: S, quantity: 8 }] }).expect(200);
    await runner.drain();
    expect(sent(id)).toHaveLength(1 + 24);
    expect(sent(id)[0]).toEqual([S, 8]);

    await w.user.put(`/api/listings/${id}`).send({ ...body, excluded: {}, variants: [{ key: S, quantity: 8 }], restock: true }).expect(200);
    await runner.drain();
    expect(sent(id)).toHaveLength(68);
    expect((await w.user.get(`/api/listings/${id}`).expect(200)).body.listing.input.restock).toBe(false);
  });

  it('store chưa cấp quyền kho: chặn khi có theo dõi kho, không chặn khi tắt', async () => {
    ctx.shopify.withoutScopes.add('read_locations');
    const w = await world();
    const img = await upload(w.user);
    const r = await w.user.post('/api/listings').send(baseInput(w, [img], { inventory: { track: true, quantity: 5 } })).expect(400);
    expect(r.body.message.join(' ')).toContain('read_locations');
    await w.user.post('/api/listings').send(baseInput(w, [img])).expect(201);
  });

  it('số lượng âm hoặc lẻ bị từ chối', async () => {
    const w = await world();
    await w.user.post('/api/listings/preview').send(baseInput(w, [], { variants: [{ key: S, quantity: -1 }] })).expect(400);
    await w.user.post('/api/listings/preview').send(baseInput(w, [], { variants: [{ key: S, quantity: 1.5 }] })).expect(400);
  });

  it('bỏ chọn collection thì chỉ gỡ cái hệ thống đã gắn, giữ cái người bán tự thêm', async () => {
    const w = await world();
    const img = await upload(w.user);
    ctx.catalog.collections.set('gifts', 'gid://shopify/Collection/2');
    const body = baseInput(w, [img], { collections: ['personalized', 'gifts'] });
    const id = (await w.user.post('/api/listings').send(body).expect(201)).body.listing.id as string;
    await runner.drain();
    const p = () => ctx.catalog.product('store-a.myshopify.com', id)!;
    expect(p().collections).toEqual(['gid://shopify/Collection/1', 'gid://shopify/Collection/2']);
    p().collections.push('gid://shopify/Collection/seller');
    await w.user.put(`/api/listings/${id}`).send({ ...body, collections: ['gifts'] }).expect(200);
    await runner.drain();
    expect(p().collections).toEqual(['gid://shopify/Collection/2', 'gid://shopify/Collection/seller']);
    await w.user.put(`/api/listings/${id}`).send({ ...body, collections: [] }).expect(200);
    await runner.drain();
    expect(p().collections).toEqual(['gid://shopify/Collection/seller']);
    ctx.catalog.collections.delete('gifts');
  });

  it('collection tự động: khớp điều kiện thì để Shopify xếp, không khớp thì thêm tay; bỏ chọn thì chỉ bỏ phần thêm tay', async () => {
    const w = await world();
    const img = await upload(w.user);
    const smart = 'gid://shopify/Collection/9';
    const src = ctx.collections.source({ rules: [{ id: 'r', field: 'TAG', relation: 'TAGGED_WITH', values: ['x'], valueMatch: 'ANY' }] });
    ctx.collections.seed('Best', { id: smart, sources: [src] });
    const body = baseInput(w, [img], { collections: ['best-sellers'] });
    const id = (await w.user.post('/api/listings').send(body).expect(201)).body.listing.id as string;
    await runner.drain();
    const pid = ctx.catalog.product('store-a.myshopify.com', id)!.id;
    const note = async () => (await w.user.get(`/api/listings/${id}`).expect(200)).body.listing.targets[0].steps.find((s: { key: string }) => s.key === 'collections').note as string;
    const live = () => ctx.collections.rows.get(smart)!.sources[0]!;
    expect(live().picked).toEqual([pid]);
    expect(await note()).toContain('đã thêm tay');

    live().matches = [pid];
    await w.user.put(`/api/listings/${id}`).send({ ...body, collections: [] }).expect(200);
    await runner.drain();
    expect(live()).toMatchObject({ picked: [], matches: [pid], excluded: [] });

    await w.user.put(`/api/listings/${id}`).send(body).expect(200);
    await runner.drain();
    expect(live().picked).toEqual([]);
    expect(await note()).toBe('có trong collection tự động best-sellers');
  }, 20_000);
});
