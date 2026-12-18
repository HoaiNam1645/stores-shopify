import type TestAgent from 'supertest/lib/agent.js';
import { ShopifyRequestError } from '../src/stores/shopify.client.js';
import { createTestApp, createUser, loginAs, resetDb, type TestContext } from './helpers.js';

let ctx: TestContext;
let admin: TestAgent;
let user: TestAgent;
let storeA: string;
let storeB: string;
let addStore: (d: string) => Promise<string>;
const num = (gid: string) => gid.split('/').pop()!;
const url = (id?: string) => `/api/menus/${storeA}${id ? `/${num(id)}` : ''}`;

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
  ctx.collections.reset();
  ctx.menus.reset();
  await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
  const u = await createUser(ctx.prisma, { email: 'u@x.com' });
  admin = await loginAs(ctx.app, 'admin@x.com');
  user = await loginAs(ctx.app, 'u@x.com');
  addStore = async (d) => (await admin.post('/api/stores').send({ name: d, domain: `${d}.myshopify.com`, clientId: 'c', clientSecret: 's' }).expect(201)).body.store.id as string;
  storeA = await addStore('store-a');
  storeB = await addStore('store-b');
  await admin.put(`/api/stores/${storeA}/members`).send({ userIds: [u.id] }).expect(200);
});

const open = async (id: string) => (await admin.get(url(id)).expect(200)).body;

describe('Menus', () => {
  it('User chỉ xem được store được gán, không ghi được; main-menu lên đầu', async () => {
    ctx.menus.seed('A phụ');
    const id = ctx.menus.seed('Main menu', [{ title: 'Home', type: 'FRONTPAGE', url: '/' }], { isDefault: true });
    const r = await user.get(url()).expect(200);
    expect(r.body.menus.map((m: { handle: string }) => m.handle)[0]).toBe('main-menu');
    expect(r.body.menus[0].topItems).toEqual(['Home']);
    const { menu } = (await user.get(url(id)).expect(200)).body;
    await user.get(`/api/menus/${storeB}`).expect(404);
    await user.post(url()).send({ title: 'X', handle: 'x', items: [] }).expect(403);
    await user.patch(url(id)).send({ hash: menu.hash, title: 'X', items: [] }).expect(403);
    await user.delete(url(id)).expect(403);
    expect(ctx.menus.writes).toEqual([]);
  });

  it('thêm mục cha và mục con: mục cũ giữ nguyên id, loại lạ giữ nguyên, có audit', async () => {
    const col = ctx.collections.seed('Pet Neckwear', { published: true });
    const id = ctx.menus.seed('Main menu', [{ title: 'Home', type: 'FRONTPAGE', url: '/' }, { title: 'About', type: 'PAGE', resourceId: 'gid://shopify/Page/5', url: '/pages/about', tags: ['x'] }], { isDefault: true });
    const before = structuredClone(ctx.menus.rows.get(id)!.items);
    const { menu } = await open(id);
    const r = await admin
      .patch(url(id))
      .send({ hash: menu.hash, title: menu.title, handle: menu.handle, items: [...menu.items, { title: 'Pet Gifts', type: 'CATALOG', items: [{ title: 'Pet Neckwear', type: 'COLLECTION', resourceId: col, url: '/collections/pet-neckwear', items: [] }] }] })
      .expect(200);
    expect(ctx.menus.rows.get(id)!.items.slice(0, 2)).toEqual(before);
    // Không đổi handle thì không gửi handle: menu mặc định bị Shopify từ chối.
    expect(ctx.menus.writes[0]!.input).not.toHaveProperty('handle');
    expect(r.body.menu.items[2]).toMatchObject({ title: 'Pet Gifts', url: '/collections/all', items: [{ title: 'Pet Neckwear', resourceId: col }] });
    expect(r.body.menu.hash).not.toBe(menu.hash);
    expect(r.body.collections[col]).toEqual({ title: 'Pet Neckwear', productsCount: 0, published: true });
    const log = await ctx.prisma.auditLog.findFirstOrThrow({ where: { action: 'menu.update' } });
    expect(log).toMatchObject({ targetType: 'menu', targetId: id, meta: { added: 2, changed: 0, removed: 0 } });
  });

  it('menu bị đổi ở nơi khác: 409, không ghi', async () => {
    const id = ctx.menus.seed('Footer', [{ title: 'A' }]);
    const { menu } = await open(id);
    ctx.menus.rows.get(id)!.items[0]!.title = 'Đổi trên Shopify';
    const r = await admin.patch(url(id)).send({ hash: menu.hash, title: 'Footer', items: [] }).expect(409);
    expect(r.body.message).toBe('Menu đã thay đổi trên Shopify. Tải lại trang rồi sửa lại.');
    await admin.patch(url(id)).send({ title: 'Footer', items: [] }).expect(400);
    expect(ctx.menus.writes).toEqual([]);
  });

  it('dữ liệu sai: 400, không ghi', async () => {
    const id = ctx.menus.seed('Footer');
    const { menu } = await open(id);
    const send = (items: unknown[]) => admin.patch(url(id)).send({ hash: menu.hash, title: 'Footer', items }).expect(400);
    await send([{ title: '', type: 'CATALOG' }]);
    await send([{ title: 'a', type: 'COLLECTION' }]);
    await send([{ title: 'a', type: 'HTTP', url: 'javascript:alert(1)' }]);
    await send([{ title: '1', type: 'CATALOG', items: [{ title: '2', type: 'CATALOG', items: [{ title: '3', type: 'CATALOG', items: [{ title: '4', type: 'CATALOG' }] }] }] }]);
    await send([{ id: 'gid://shopify/MenuItem/999999', title: 'a', type: 'CATALOG' }]);
    expect(ctx.menus.writes).toEqual([]);
  });

  it('thiếu scope: chỉ màn Menu báo, nêu tên scope; store vẫn dùng và đăng được', async () => {
    ctx.shopify.withoutScopes.add('write_online_store_navigation');
    storeA = await addStore('store-c');
    const r = await admin.get(url()).expect(403);
    expect(r.body).toMatchObject({ code: 'MENU_SCOPE_MISSING' });
    expect(r.body.message).toContain('read_online_store_navigation');
    expect(r.body.message).toContain('write_online_store_navigation');
    expect((await admin.post(url()).send({ title: 'X', handle: 'x', items: [] }).expect(403)).body.code).toBe('MENU_SCOPE_MISSING');
    const store = (await admin.get(`/api/stores/${storeA}`).expect(200)).body.store;
    expect(store).toMatchObject({ status: 'CONNECTED', missingScopes: [] });
    await admin.get(`/api/collections/${storeA}`).expect(200);
  });

  it('chỉ có quyền đọc: xem được, không ghi được', async () => {
    const id = ctx.menus.seed('Footer');
    await ctx.prisma.store.update({ where: { id: storeA }, data: { grantedScopes: ['read_online_store_navigation'] } });
    const { menu, canWrite } = await open(id);
    expect(canWrite).toBe(false);
    await admin.patch(url(id)).send({ hash: menu.hash, title: 'X', items: [] }).expect(403);
  });

  it('quyền vừa bị gỡ trên Shopify: cũng báo thiếu scope', async () => {
    ctx.menus.failRead = new ShopifyRequestError('Access denied for menus field.');
    expect((await admin.get(url()).expect(403)).body.code).toBe('MENU_SCOPE_MISSING');
  });

  it('menu mặc định: không xoá, không đổi handle; menu thường thì được', async () => {
    const main = ctx.menus.seed('Main menu', [], { isDefault: true });
    const { menu } = await open(main);
    await admin.delete(url(main)).expect(422);
    await admin.patch(url(main)).send({ hash: menu.hash, title: 'Main menu', handle: 'khac', items: [] }).expect(400);
    expect(ctx.menus.writes).toEqual([]);

    const other = ctx.menus.seed('Other');
    const o = await open(other);
    await admin.patch(url(other)).send({ hash: o.menu.hash, title: 'Other', handle: 'khac', items: [] }).expect(200);
    expect(ctx.menus.rows.get(other)!.handle).toBe('khac');
    await admin.delete(url(other)).expect(200);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'menu.delete' } })).toBe(1);
  });

  it('tạo xong nhưng đọc lại lỗi: vẫn báo đã tạo kèm cảnh báo', async () => {
    ctx.menus.failReadAfterWrite = true;
    const r = await admin.post(url()).send({ title: 'Pets', handle: 'pets', items: [{ title: 'Tất cả', type: 'CATALOG' }] }).expect(201);
    expect(r.body).toMatchObject({ id: expect.stringContaining('gid://shopify/Menu/'), menu: null });
    expect(r.body.warning).toContain('Đã tạo menu nhưng chưa đọc lại được');
    expect(ctx.menus.writes).toHaveLength(1);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'menu.create' } })).toBe(1);
  });

  it('mất mạng lúc ghi: báo không rõ kết quả, nhắc kiểm tra trước khi bấm lại', async () => {
    const id = ctx.menus.seed('Footer');
    const { menu } = await open(id);
    ctx.menus.failWrite = new ShopifyRequestError('Không kết nối được', true);
    expect((await admin.post(url()).send({ title: 'P', handle: 'p', items: [] }).expect(502)).body.message).toContain('Không rõ Shopify đã tạo menu chưa');
    expect((await admin.patch(url(id)).send({ hash: menu.hash, title: 'P', items: [] }).expect(502)).body.message).toContain('Không rõ Shopify đã lưu menu chưa');
  });

  it('handle trùng: báo lỗi của Shopify; collection đã xoá có trạng thái null', async () => {
    const id = ctx.menus.seed('Pets', [{ title: 'Cũ', type: 'COLLECTION', resourceId: 'gid://shopify/Collection/999', url: '/collections/cu' }]);
    expect((await admin.post(url()).send({ title: 'Pets', handle: 'pets', items: [] }).expect(422)).body.message).toContain('already been taken');
    expect((await open(id)).collections).toEqual({ 'gid://shopify/Collection/999': null });
  });
});
