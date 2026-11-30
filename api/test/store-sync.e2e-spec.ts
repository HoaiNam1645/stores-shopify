import { CryptoService } from '../src/common/crypto.service.js';
import { StoreSyncService } from '../src/stores/store-sync.service.js';
import { createTestApp, createUser, loginAs, resetDb, type TestContext } from './helpers.js';

let ctx: TestContext;
let sync: StoreSyncService;

beforeAll(async () => {
  ctx = await createTestApp();
  sync = ctx.app.get(StoreSyncService);
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetDb(ctx.prisma);
  ctx.shopify.reset();
});

async function addStores(...domains: string[]) {
  await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
  const admin = await loginAs(ctx.app, 'admin@x.com');
  const ids: string[] = [];
  for (const d of domains) {
    const res = await admin.post('/api/stores').send({ name: d, domain: d, clientId: `id-${d}`, clientSecret: 'secret' }).expect(201);
    ids.push(res.body.store.id);
  }
  ctx.shopify.calls = [];
  return { admin, ids };
}

describe('Job làm mới store', () => {
  it('cập nhật số liệu, dùng lại token còn hạn, không ghi audit', async () => {
    const { ids } = await addStores('store-a', 'store-b');
    const auditBefore = await ctx.prisma.auditLog.count();
    ctx.shopify.ordersToday = 9;

    const result = await sync.runOnce();

    expect(result).toEqual({ skipped: false, total: 2, connected: 2, failed: 0 });
    expect(ctx.shopify.calls.filter((c) => c.startsWith('token:'))).toEqual([]);
    for (const id of ids) {
      const s = await ctx.prisma.store.findUniqueOrThrow({ where: { id } });
      expect(s.ordersToday).toBe(9);
      expect(s.status).toBe('CONNECTED');
    }
    expect(await ctx.prisma.auditLog.count()).toBe(auditBefore);
  });

  it('token bị thu hồi nhưng Client Secret còn đúng: xin token mới, vẫn Đã kết nối', async () => {
    const { ids } = await addStores('store-a');
    const row = await ctx.prisma.store.findUniqueOrThrow({ where: { id: ids[0] } });
    const oldToken = ctx.app.get(CryptoService).decrypt(row.accessTokenEnc!);
    ctx.shopify.revoked.add(oldToken);

    await sync.runOnce();

    const after = await ctx.prisma.store.findUniqueOrThrow({ where: { id: ids[0] } });
    expect(after.status).toBe('CONNECTED');
    expect(ctx.shopify.calls.filter((c) => c.startsWith('token:'))).toHaveLength(1);
    expect(ctx.app.get(CryptoService).decrypt(after.accessTokenEnc!)).not.toBe(oldToken);
  });

  it('token hết hạn thì xin token mới trước khi đọc', async () => {
    const { ids } = await addStores('store-a');
    await ctx.prisma.store.update({ where: { id: ids[0] }, data: { tokenExpiresAt: new Date(Date.now() + 60_000) } });
    await sync.runOnce();
    expect(ctx.shopify.calls).toEqual(['token:store-a.myshopify.com', 'read:store-a.myshopify.com']);
  });

  it('app bị gỡ hoặc đổi secret: store đó chuyển Token lỗi, store khác vẫn chạy', async () => {
    const { ids } = await addStores('store-a', 'store-b');
    const a = await ctx.prisma.store.findUniqueOrThrow({ where: { id: ids[0] } });
    ctx.shopify.revoked.add(ctx.app.get(CryptoService).decrypt(a.accessTokenEnc!));
    ctx.shopify.failAuthFor.add('store-a.myshopify.com');
    ctx.shopify.ordersToday = 5;

    const result = await sync.runOnce();

    expect(result).toMatchObject({ total: 2, connected: 1, failed: 1 });
    const after = await ctx.prisma.store.findUniqueOrThrow({ where: { id: ids[0] } });
    expect(after.status).toBe('TOKEN_ERROR');
    expect(after.lastError).toContain('Client Secret');
    expect(after.accessTokenEnc).toBeNull();
    expect((await ctx.prisma.store.findUniqueOrThrow({ where: { id: ids[1] } })).ordersToday).toBe(5);

    // Sửa xong trên Shopify: lần chạy sau tự trở lại Đã kết nối.
    ctx.shopify.failAuthFor.clear();
    await sync.runOnce();
    expect((await ctx.prisma.store.findUniqueOrThrow({ where: { id: ids[0] } })).status).toBe('CONNECTED');
  });

  it('không chạy chồng hai lần', async () => {
    await addStores('store-a');
    const [first, second] = await Promise.all([sync.runOnce(), sync.runOnce()]);
    expect([first.skipped, second.skipped].filter(Boolean)).toHaveLength(1);
  });
});
