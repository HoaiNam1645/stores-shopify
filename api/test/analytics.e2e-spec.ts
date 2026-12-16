import { addDays, todayIn } from '../src/analytics/analytics-math.js';
import { AnalyticsSyncService } from '../src/analytics/analytics-sync.service.js';
import { createTestApp, createUser, loginAs, resetDb, type TestContext } from './helpers.js';

let ctx: TestContext;
let sync: AnalyticsSyncService;

beforeAll(async () => {
  ctx = await createTestApp();
  sync = ctx.app.get(AnalyticsSyncService);
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetDb(ctx.prisma);
  ctx.shopify.reset();
  ctx.ql.reset();
});

const TZ = 'Asia/Ho_Chi_Minh';
const today = () => todayIn(TZ);

async function setup() {
  await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
  const admin = await loginAs(ctx.app, 'admin@x.com');
  const body = (d: string) => ({ name: d.toUpperCase(), domain: `${d}.myshopify.com`, clientId: 'cid', clientSecret: 'secret' });
  const a = (await admin.post('/api/stores').send(body('store-a')).expect(201)).body.store.id as string;
  const b = (await admin.post('/api/stores').send(body('store-b')).expect(201)).body.store.id as string;
  return { admin, a, b };
}

describe('Kéo số thống kê', () => {
  it('lần đầu kéo 400 ngày số tổng và 90 ngày số chi tiết; lần sau chỉ 3 ngày gần nhất', async () => {
    const { a } = await setup();
    await sync.runAll(a);
    expect(await ctx.prisma.analyticsDaily.count({ where: { storeId: a } })).toBe(400);
    const days = await ctx.prisma.analyticsBreakdown.groupBy({ by: ['day'], where: { storeId: a, dimension: 'device' } });
    expect(days).toHaveLength(90);
    const store = await ctx.prisma.store.findUniqueOrThrow({ where: { id: a } });
    expect(store.analyticsSyncedAt).toBeTruthy();
    expect(store.analyticsError).toBeNull();
    expect(ctx.ql.queries[0]!.q).toContain(`SINCE ${addDays(today(), -399)} UNTIL ${today()}`);

    ctx.ql.queries = [];
    ctx.ql.salesPerDay.set('store-a.myshopify.com', 150);
    await sync.runAll(a);
    expect(ctx.ql.queries.every((x) => x.q.includes(`SINCE ${addDays(today(), -2)} UNTIL ${today()}`))).toBe(true);
    // Ngày cũ giữ nguyên, 3 ngày gần nhất cập nhật số mới, không trùng dòng
    expect(await ctx.prisma.analyticsDaily.count({ where: { storeId: a } })).toBe(400);
    const recent = await ctx.prisma.analyticsDaily.findMany({ where: { storeId: a, totalSales: 150 } });
    expect(recent).toHaveLength(3);
  });

  it('store thiếu read_reports hoặc mất kết nối: ghi lỗi, không kéo, không làm hỏng store khác', async () => {
    const { a, b } = await setup();
    await ctx.prisma.store.update({ where: { id: a }, data: { missingScopes: ['read_reports'] } });
    await ctx.prisma.store.update({ where: { id: b }, data: { status: 'TOKEN_ERROR' } });
    const r = await sync.runAll();
    expect(r.map((x) => x.error)).toEqual(['Thiếu quyền read_reports để đọc thống kê', 'Store mất kết nối']);
    expect(ctx.ql.queries).toHaveLength(0);
    expect((await ctx.prisma.store.findUniqueOrThrow({ where: { id: a } })).analyticsError).toBe('Thiếu quyền read_reports để đọc thống kê');
  });
});

describe('Màn tổng quan', () => {
  it('cộng mọi store, so kỳ trước, chỉ số tính lại từ tổng (không cộng tỷ lệ)', async () => {
    const { admin, a, b } = await setup();
    ctx.ql.salesPerDay.set('store-b.myshopify.com', 50);
    await sync.runAll();
    const from = addDays(today(), -6);
    const r = (await admin.get(`/api/analytics/overview?from=${from}&to=${today()}`).expect(200)).body;
    expect(r.compareRange).toEqual({ from: addDays(from, -7), to: addDays(from, -1) });
    // 7 ngày × (100 + 50)
    expect(r.totals.totalSales.value).toBe(1050);
    expect(r.totals.orders.value).toBe(28);
    expect(r.totals.aov.value).toBeCloseTo(1050 / 28);
    expect(r.totals.sessions.value).toBe(1400);
    expect(r.totals.conversionRate.value).toBeCloseTo(28 / 1400);
    expect(r.totals.totalSales.change).toBe(0);
    expect(r.stores.map((s: { id: string; series: number[] }) => [s.id, s.series.length])).toEqual([[a, 7], [b, 7]]);
    expect(r.stores[1].series[0]).toBe(50);
    expect(r.warnings).toEqual([]);
    // Lọc một store
    const one = (await admin.get(`/api/analytics/overview?from=${from}&to=${today()}&storeIds=${b}`).expect(200)).body;
    expect(one.totals.totalSales.value).toBe(350);
  });

  it('quy đổi EUR theo tỷ giá ngày; VND không có tỷ giá thì báo và không cộng vào tổng', async () => {
    const { admin, a, b } = await setup();
    await ctx.prisma.store.update({ where: { id: a }, data: { currency: 'EUR' } });
    await ctx.prisma.store.update({ where: { id: b }, data: { currency: 'VND' } });
    await sync.runAll();
    const from = addDays(today(), -6);
    const r = (await admin.get(`/api/analytics/overview?from=${from}&to=${today()}`).expect(200)).body;
    expect(r.currency).toBe('USD');
    expect(r.totals.totalSales.value).toBeCloseTo(700 * 1.1);
    expect(r.stores.find((s: { id: string }) => s.id === b).convertible).toBe(false);
    expect(r.warnings).toContain('Không có tỷ giá để quy đổi STORE-B (VND) về USD; các store này không được cộng vào tổng.');
    // Tiền gốc, khác tiền tệ: không có tổng
    const orig = (await admin.get(`/api/analytics/overview?from=${from}&to=${today()}&currency=original`).expect(200)).body;
    expect(orig.totals).toBeNull();
    expect(orig.stores[0].kpis.totalSales.value).toBe(700);
    expect(orig.warnings.at(-1)).toContain('chọn “USD (quy đổi)” để xem tổng');
  });

  it('sản phẩm đăng từ Macor được đánh dấu và gom doanh thu theo template', async () => {
    const { admin, a } = await setup();
    const t = await admin.post('/api/templates').send({ name: 'Áo thun', code: 'TS', kind: 'Áo', config: (await admin.get('/api/templates/presets/shirt')).body.config }).expect(201);
    const listing = await ctx.prisma.listing.create({
      data: { title: 'Áo Gia đình', productCode: '0001', handle: 'ao-thun-gia-dinh', status: 'ACTIVE', templateId: t.body.template.id, templateCode: 'TS', templateName: 'Áo thun', templateVersion: 1, config: {}, input: {}, variantCount: 1 },
    });
    await ctx.prisma.listingTarget.create({ data: { listingId: listing.id, storeId: a, storeName: 'STORE-A', storeDomain: 'store-a.myshopify.com', status: 'SUCCEEDED', steps: [], productId: 'gid://shopify/Product/555', productHandle: 'ao-thun-gia-dinh' } });
    ctx.ql.productIds.set('store-a.myshopify.com', '555');
    await sync.runAll(a);
    const from = addDays(today(), -9);
    const r = (await admin.get(`/api/analytics/overview?from=${from}&to=${today()}&storeIds=${a}`).expect(200)).body;
    expect(r.topProducts.slice(0, 2)).toEqual([
      { title: 'Áo Gia đình', storeId: a, storeName: 'STORE-A', sales: 600, orders: 10, units: 10, listed: true, listingId: listing.id },
      { title: 'Sản phẩm khác', storeId: a, storeName: 'STORE-A', sales: 400, orders: 10, units: 20, listed: false, listingId: null },
    ]);
    expect(r.byTemplate).toEqual([{ name: 'Áo thun', sales: 600 }, { name: 'Không đăng từ Macor', sales: 400 }]);

    const d = (await admin.get(`/api/analytics/stores/${a}?from=${from}&to=${today()}`).expect(200)).body;
    expect(d.listedProducts).toEqual([{ listingId: listing.id, title: 'Áo Gia đình', templateName: 'Áo thun', landingSessions: 200, orders: 10, units: 10, sales: 600, conversionRate: 0.05 }]);
  });

  it('chỉ Admin; ngày sai hoặc khoảng quá 366 ngày bị từ chối', async () => {
    const { admin } = await setup();
    await createUser(ctx.prisma, { email: 'u@x.com' });
    const u = await loginAs(ctx.app, 'u@x.com');
    await u.get(`/api/analytics/overview?from=${today()}&to=${today()}`).expect(403);
    await admin.get('/api/analytics/overview?from=2026-02-30&to=2026-03-01').expect(400);
    await admin.get(`/api/analytics/overview?from=${today()}&to=${addDays(today(), -1)}`).expect(400);
    await admin.get(`/api/analytics/overview?from=${addDays(today(), -400)}&to=${today()}`).expect(400);
  });
});

describe('Chi tiết store', () => {
  it('8 chỉ số, phân rã doanh thu, phễu, traffic, khách quay lại; gom theo tuần; xuất CSV', async () => {
    const { admin, a } = await setup();
    await sync.runAll(a);
    const from = addDays(today(), -13);
    const r = (await admin.get(`/api/analytics/stores/${a}?from=${from}&to=${today()}`).expect(200)).body;
    expect(r.kpis.totalSales.value).toBe(1400);
    expect(r.kpis.grossSales.value).toBe(1540);
    expect(r.kpis.ordersFulfilled.value).toBe(14);
    expect(r.kpis.returningShare.value).toBe(0.5);
    expect(r.breakdown.find((x: { key: string }) => x.key === 'discounts').cur).toBe(-140);
    expect(r.funnel.map((f: { count: number }) => f.count)).toEqual([1400, 140, 70, 28]);
    expect(r.funnel[3].share).toBeCloseTo(0.02);
    expect(r.devices.map((x: { key: string; share: number }) => [x.key, x.share])).toEqual([['desktop', 0.7], ['mobile', 0.3]]);
    expect(r.landingPages[0]).toEqual({ path: '/', sessions: 1120, conversionRate: 14 / 1120 });
    expect(r.customers.map((c: { label: string }) => c.label).sort()).toEqual(['Khách mới', 'Khách quay lại']);
    expect(r.series).toHaveLength(14);
    expect(r.previousSeries).toHaveLength(14);
    expect(r.store.shopifyAnalyticsUrl).toBe('https://admin.shopify.com/store/store-a/analytics');

    const w = (await admin.get(`/api/analytics/stores/${a}?from=${from}&to=${today()}&granularity=week`).expect(200)).body;
    expect(w.series.length).toBeGreaterThanOrEqual(2);
    expect(w.series.length).toBeLessThanOrEqual(3);
    expect(w.series.reduce((n: number, x: { totalSales: number }) => n + x.totalSales, 0)).toBe(1400);

    const csv = await admin.get(`/api/analytics/stores/${a}/export.csv?from=${from}&to=${today()}`).expect(200);
    const lines = csv.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines).toHaveLength(15);
    expect(lines[0]!.startsWith('Ngày,Tổng doanh thu')).toBe(true);
    expect(lines[1]).toBe(`${from},100,110,-10,0,100,0,0,2,1,100,10,5,2,USD`);
  });
});
