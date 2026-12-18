import type TestAgent from 'supertest/lib/agent.js';
import { ShopifyRequestError } from '../src/stores/shopify.client.js';
import { png } from './png.js';
import { createTestApp, createUser, loginAs, resetDb, type TestContext } from './helpers.js';

let ctx: TestContext;
let admin: TestAgent;
let user: TestAgent;
let storeA: string;
let storeB: string;
const P = (n: number) => `gid://shopify/Product/${n}`;
const num = (gid: string) => gid.split('/').pop()!;
const tag = (values: string[], id: string | null = null) => ({ id, field: 'TAG', relation: 'TAGGED_WITH', values });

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
  await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
  const u = await createUser(ctx.prisma, { email: 'u@x.com' });
  admin = await loginAs(ctx.app, 'admin@x.com');
  user = await loginAs(ctx.app, 'u@x.com');
  const add = async (d: string) => (await admin.post('/api/stores').send({ name: d, domain: `${d}.myshopify.com`, clientId: 'c', clientSecret: 's' }).expect(201)).body.store.id as string;
  storeA = await add('store-a');
  storeB = await add('store-b');
  await admin.put(`/api/stores/${storeA}/members`).send({ userIds: [u.id] }).expect(200);
});

describe('Collections', () => {
  it('User chỉ xem được store được gán, không ghi được', async () => {
    const id = num(ctx.collections.seed('Dog Bandanas'));
    const r = await user.get(`/api/collections/${storeA}?q=dog`).expect(200);
    expect(r.body.collections).toMatchObject([{ title: 'Dog Bandanas', kind: 'MANUAL' }]);
    await user.get(`/api/collections/${storeA}/${id}`).expect(200);
    await user.get(`/api/collections/${storeB}`).expect(404);
    await user.post(`/api/collections/${storeA}`).send({ title: 'X' }).expect(403);
    await user.patch(`/api/collections/${storeA}/${id}`).send({ title: 'X' }).expect(403);
    await user.delete(`/api/collections/${storeA}/${id}`).expect(403);
    await user.post(`/api/collections/${storeA}/${id}/products`).send({ productIds: [P(1)] }).expect(403);
    expect(ctx.collections.writes).toEqual([]);
  });

  it('tạo collection tự động, đưa lên Online Store, có audit', async () => {
    const r = await admin.post(`/api/collections/${storeA}`).send({ title: 'Dogs', rules: { match: 'ANY', conditions: [tag(['dog', 'puppy'])] } }).expect(201);
    expect(r.body.warning).toBeNull();
    expect(r.body.collection).toMatchObject({ title: 'Dogs', kind: 'SMART', published: true, rules: { match: 'ANY', conditions: [{ field: 'TAG', values: ['dog', 'puppy'] }] }, rulesLocked: false });
    expect(await ctx.prisma.auditLog.count({ where: { action: 'collection.create', targetType: 'collection' } })).toBe(1);
  });

  it('đưa lên kênh bán lỗi: vẫn báo đã tạo, kèm cảnh báo', async () => {
    ctx.collections.failPublish = true;
    const r = await admin.post(`/api/collections/${storeA}`).send({ title: 'Dogs' }).expect(201);
    expect(r.body.warning).toContain('Đã tạo collection nhưng chưa đưa lên');
  });

  it('sửa chỉ gửi trường đã đổi; đổi handle thì chuyển hướng link cũ; điều kiện giữ nguyên không ghi lại', async () => {
    const src = ctx.collections.source({ rules: [{ id: 'r1', field: 'TAG', relation: 'TAGGED_WITH', values: ['dog'], valueMatch: 'ANY' }], otherConditions: ['Product category'] });
    const id = num(ctx.collections.seed('Dogs', { sources: [src] }));
    const r = await admin.patch(`/api/collections/${storeA}/${id}`).send({ title: 'Dogs', handle: 'dog-gifts', published: true, rules: { match: 'ALL', conditions: [tag(['dog'], 'r1')] } }).expect(200);
    expect(ctx.collections.writes).toEqual([{ op: 'update', input: { handle: 'dog-gifts', redirectNewHandle: true } }, { op: 'publish' }]);
    expect(r.body.collection).toMatchObject({ handle: 'dog-gifts', published: true, otherConditions: ['Product category'] });

    await admin.patch(`/api/collections/${storeA}/${id}`).send({ rules: { match: 'ALL', conditions: [tag(['cat'], 'r1')] } }).expect(200);
    expect(ctx.collections.writes.at(-1)!.input!.sourcesToUpdate).toEqual([
      { condition: { id: src.id, inclusion: { matchType: 'ALL', conditionsToDelete: ['r1'], conditionsToCreate: [{ productTag: { relation: 'TAGGED_WITH', values: ['cat'], matchType: 'ANY' } }] } } },
    ]);
    // Điều kiện đã bị đổi trên Shopify trong lúc sửa.
    await admin.patch(`/api/collections/${storeA}/${id}`).send({ rules: { match: 'ALL', conditions: [tag(['x'], 'r1')] } }).expect(409);
  });

  it('nhiều nguồn điều kiện: không cho sửa điều kiện, vẫn sửa được phần khác', async () => {
    const mk = (id: string) => ctx.collections.source({ rules: [{ id, field: 'TAG', relation: 'TAGGED_WITH', values: [id], valueMatch: 'ANY' }] });
    const id = num(ctx.collections.seed('Mix', { sources: [mk('a'), mk('b')] }));
    expect((await admin.get(`/api/collections/${storeA}/${id}`).expect(200)).body.collection.rulesLocked).toBe(true);
    await admin.patch(`/api/collections/${storeA}/${id}`).send({ rules: { match: 'ALL', conditions: [] } }).expect(400);
    await admin.patch(`/api/collections/${storeA}/${id}`).send({ title: 'Mix 2' }).expect(200);
  });

  it('thêm, gỡ sản phẩm chọn tay', async () => {
    const id = num(ctx.collections.seed('Gifts'));
    await admin.post(`/api/collections/${storeA}/${id}/products`).send({ productIds: [P(1), P(2), P(1)] }).expect(200);
    await admin.post(`/api/collections/${storeA}/${id}/products`).send({ productIds: [P(3)] }).expect(200);
    expect(ctx.collections.writes.map((w) => Object.keys(w.input!)[0])).toEqual(['sourcesToCreate', 'sourcesToUpdate']);
    expect((await admin.get(`/api/collections/${storeA}/${id}/products`).expect(200)).body.products).toHaveLength(3);
    const r = await admin.post(`/api/collections/${storeA}/${id}/products/remove`).send({ productIds: [P(1)] }).expect(200);
    expect(r.body).toEqual({ removed: 1, skipped: 0 });
    expect((await admin.get(`/api/collections/${storeA}/${id}/products`).expect(200)).body.products).toHaveLength(2);
    await admin.post(`/api/collections/${storeA}/${id}/products`).send({ productIds: ['abc'] }).expect(400);
  });

  it('gỡ sản phẩm vừa chọn tay vừa khớp điều kiện: loại trừ nên ra hẳn; thêm lại thì bỏ loại trừ', async () => {
    const src = ctx.collections.source({ rules: [{ id: 'r1', field: 'TAG', relation: 'TAGGED_WITH', values: ['dog'], valueMatch: 'ANY' }], picked: [P(1)], matches: [P(1), P(2)] });
    const id = num(ctx.collections.seed('Dogs', { sources: [src] }));
    const list = async () => (await admin.get(`/api/collections/${storeA}/${id}/products`).expect(200)).body.products.map((p: { id: string }) => p.id);
    expect((await admin.post(`/api/collections/${storeA}/${id}/products/remove`).send({ productIds: [P(1)] }).expect(200)).body).toEqual({ removed: 1, skipped: 0 });
    expect(ctx.collections.writes.at(-1)!.input).toEqual({ sourcesToUpdate: [{ condition: { id: src.id, inclusion: { selectionsToRemove: [{ productId: P(1) }] }, exclusion: { selectionsToAdd: [{ productId: P(1) }] } } }] });
    expect(await list()).toEqual([P(2)]);
    await admin.post(`/api/collections/${storeA}/${id}/products`).send({ productIds: [P(1)] }).expect(200);
    expect(await list()).toEqual([P(1), P(2)]);
  });

  it('sản phẩm đến từ nguồn dùng chung không sửa được: không báo đã gỡ', async () => {
    const id = num(ctx.collections.seed('Shared', { sources: [ctx.collections.source({ editable: false, picked: [P(1)] })] }));
    const r = await admin.post(`/api/collections/${storeA}/${id}/products/remove`).send({ productIds: [P(1)] }).expect(409);
    expect(r.body.message).toContain('vẫn còn');
  }, 15_000);

  it('tạo xong mà đọc lại lỗi: vẫn báo thành công kèm id; không rõ đã tạo chưa thì nhắc kiểm tra', async () => {
    ctx.collections.failDetail = true;
    const r = await admin.post(`/api/collections/${storeA}`).send({ title: 'Dogs' }).expect(201);
    expect(r.body).toMatchObject({ collection: null, id: [...ctx.collections.rows.keys()][0] });
    expect(r.body.warning).toContain('Đã tạo collection');
    ctx.collections.failCreate = new ShopifyRequestError('Không kết nối được tới store-a', true);
    const e = await admin.post(`/api/collections/${storeA}`).send({ title: 'Cats' }).expect(502);
    expect(e.body.message).toContain('kiểm tra trước khi bấm tạo lại');
  });

  it('ảnh: tải từ hệ thống lên; null thì bỏ ảnh', async () => {
    const up = (await admin.post('/api/uploads').attach('file', png(64, 64, 1), 'a.png').expect(201)).body.upload.id;
    const id = num(ctx.collections.seed('Gifts'));
    const r = await admin.patch(`/api/collections/${storeA}/${id}`).send({ imageUploadId: up }).expect(200);
    expect(r.body.collection.imageUrl).toContain('staged://a.png');
    await admin.patch(`/api/collections/${storeA}/${id}`).send({ imageUploadId: null }).expect(200);
    expect(ctx.collections.writes.at(-1)!.input).toEqual({ image: null });
  });

  it('báo template đang dùng handle; lỗi Shopify hiện rõ; xoá; id sai', async () => {
    const { body } = await admin.get('/api/templates/presets/shirt').expect(200);
    body.config.defaults.collections = ['gifts'];
    await admin.post('/api/templates').send({ name: 'Áo thun', code: 'TS', kind: 'Áo', config: body.config }).expect(201);
    ctx.collections.seed('Other');
    const id = num(ctx.collections.seed('Gifts'));
    expect((await admin.get(`/api/collections/${storeA}/${id}`).expect(200)).body.collection.templates).toEqual(['Áo thun']);
    const e = await admin.patch(`/api/collections/${storeA}/${id}`).send({ handle: 'other' }).expect(422);
    expect(e.body.message).toContain('Handle has already been taken');
    await admin.delete(`/api/collections/${storeA}/${id}`).expect(200);
    await admin.get(`/api/collections/${storeA}/${id}`).expect(404);
    await admin.get(`/api/collections/${storeA}/abc`).expect(400);
  });
});
