import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { AnalyticsBreakdown, AnalyticsDaily, Store } from '@prisma/client';
import { z } from 'zod';
import { parseOrThrow } from '../common/zod.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { compareRange, daysOf, fromDate, isDay, lengthOf, pctChange, ratio, round2, todayIn, toDate, weekStart, type DayRange } from './analytics-math.js';
import { BREAKDOWN_DAYS } from './analytics-sync.service.js';
import { FxService } from './fx.service.js';
import { BRAND_NAME } from '../common/brand.js';

/** Nhóm sản phẩm không có trong lịch sử đăng của hệ thống. */
const NOT_LISTED = `Không đăng từ ${BRAND_NAME}`;

const day = z.string().refine(isDay, 'Ngày dạng YYYY-MM-DD');
const baseQuery = z
  .object({
    from: day,
    to: day,
    compare: z.enum(['previous_period', 'previous_year', 'none']).default('previous_period'),
  })
  .refine((q) => q.from <= q.to, 'Ngày bắt đầu phải trước ngày kết thúc')
  .refine((q) => lengthOf(q) <= 366, 'Khoảng thời gian tối đa 366 ngày');

const overviewQuery = baseQuery.and(
  z.object({
    storeIds: z
      .string()
      .default('')
      .transform((s) => s.split(',').filter(Boolean))
      .pipe(z.array(z.string().uuid())),
    currency: z.enum(['usd', 'original']).default('usd'),
  }),
);

const storeQuery = baseQuery.and(z.object({ granularity: z.enum(['day', 'week']).default('day') }));

interface Totals {
  totalSales: number;
  orders: number;
  grossSales: number;
  discounts: number;
  returns: number;
  netSales: number;
  shipping: number;
  taxes: number;
  ordersFulfilled: number;
  sessions: number;
  cartSessions: number;
  checkoutSessions: number;
  completedSessions: number;
}

const MONEY: (keyof Totals)[] = ['totalSales', 'grossSales', 'discounts', 'returns', 'netSales', 'shipping', 'taxes'];
const zero = (): Totals => ({ totalSales: 0, orders: 0, grossSales: 0, discounts: 0, returns: 0, netSales: 0, shipping: 0, taxes: 0, ordersFulfilled: 0, sessions: 0, cartSessions: 0, checkoutSessions: 0, completedSessions: 0 });

type Convert = (amount: number, day: string) => number | null;

/** Cộng các ngày; tiền quy đổi bằng convert (null = không quy đổi được → báo thiếu). */
function sum(rows: AnalyticsDaily[], convert: Convert): { t: Totals; missingFx: boolean } {
  const t = zero();
  let missingFx = false;
  for (const r of rows) {
    const d = fromDate(r.day);
    for (const k of Object.keys(t) as (keyof Totals)[]) {
      const v = r[k] as number;
      if (MONEY.includes(k)) {
        const c = convert(v, d);
        if (c === null) missingFx = true;
        else t[k] += c;
      } else t[k] += v;
    }
  }
  for (const k of MONEY) t[k] = round2(t[k]);
  return { t, missingFx };
}

function kpi(cur: number | null, prev: number | null) {
  return { value: cur, prev, change: pctChange(cur, prev) };
}

function headline(cur: Totals, prev: Totals | null) {
  const p = (f: (t: Totals) => number | null) => (prev ? f(prev) : null);
  const aov = (t: Totals) => ratio(t.totalSales, t.orders);
  const cr = (t: Totals) => ratio(t.completedSessions, t.sessions);
  return {
    totalSales: kpi(cur.totalSales, p((t) => t.totalSales)),
    orders: kpi(cur.orders, p((t) => t.orders)),
    aov: kpi(aov(cur), p(aov)),
    sessions: kpi(cur.sessions, p((t) => t.sessions)),
    conversionRate: kpi(cr(cur), p(cr)),
  };
}

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fx: FxService,
  ) {}

  private async daily(storeIds: string[], r: DayRange) {
    return this.prisma.analyticsDaily.findMany({ where: { storeId: { in: storeIds }, day: { gte: toDate(r.from), lte: toDate(r.to) } }, orderBy: { day: 'asc' } });
  }

  private async breakdown(storeIds: string[], r: DayRange, dimension: string) {
    return this.prisma.analyticsBreakdown.findMany({ where: { storeId: { in: storeIds }, dimension, day: { gte: toDate(r.from), lte: toDate(r.to) } } });
  }

  /** Quy đổi theo chế độ: usd = tỷ giá ngày; original = giữ nguyên. */
  private async converters(stores: Store[], mode: 'usd' | 'original', span: DayRange): Promise<Map<string, Convert | null>> {
    const out = new Map<string, Convert | null>();
    for (const s of stores) out.set(s.id, mode === 'original' ? (a) => a : await this.fx.converter(s.currency ?? 'USD', span.from, span.to));
    return out;
  }

  /** Sản phẩm đăng từ hệ thống: id số của sản phẩm Shopify → tên template, tiêu đề lượt đăng. */
  private async listedProducts(storeIds: string[]) {
    const targets = await this.prisma.listingTarget.findMany({
      where: { storeId: { in: storeIds }, productId: { not: null } },
      select: { storeId: true, productId: true, productHandle: true, listingId: true, listing: { select: { title: true, templateName: true, templateCode: true } } },
    });
    return new Map(targets.map((t) => [`${t.storeId}|${t.productId!.split('/').pop()}`, t]));
  }

  async overview(query: unknown) {
    const q = parseOrThrow(overviewQuery, query);
    const all = await this.prisma.store.findMany({ orderBy: { createdAt: 'asc' } });
    const stores = q.storeIds.length ? all.filter((s) => q.storeIds.includes(s.id)) : all;
    if (q.storeIds.length && stores.length !== q.storeIds.length) throw new NotFoundException('Không tìm thấy store');
    const range: DayRange = { from: q.from, to: q.to };
    const prevRange = compareRange(range, q.compare);
    const span = { from: prevRange && prevRange.from < range.from ? prevRange.from : range.from, to: range.to };
    const conv = await this.converters(stores, q.currency, span);
    const currencies = [...new Set(stores.map((s) => s.currency ?? 'USD'))];
    // Chế độ tiền gốc mà các store khác tiền: không cộng chung được.
    const mixed = q.currency === 'original' && currencies.length > 1;
    const unconvertible = stores.filter((s) => conv.get(s.id) === null).map((s) => `${s.name} (${s.currency})`);

    const cur = await this.daily(stores.map((s) => s.id), range);
    const prev = prevRange ? await this.daily(stores.map((s) => s.id), prevRange) : [];
    const days = daysOf(range);
    const storeRows = stores.map((s) => {
      const c = conv.get(s.id);
      const own = (rows: AnalyticsDaily[]) => rows.filter((r) => r.storeId === s.id);
      const a = c ? sum(own(cur), c) : null;
      const b = c && prevRange ? sum(own(prev), c) : null;
      const series = days.map((d) => {
        const r = cur.find((x) => x.storeId === s.id && fromDate(x.day) === d);
        return r && c ? round2(c(r.totalSales, d) ?? 0) : 0;
      });
      return {
        id: s.id,
        name: s.name,
        currency: s.currency,
        timezone: s.timezone,
        displayCurrency: q.currency === 'usd' ? 'USD' : s.currency,
        syncedAt: s.analyticsSyncedAt,
        syncError: s.analyticsError,
        hasData: !!s.analyticsFrom,
        convertible: !!c,
        kpis: a ? headline(a.t, b?.t ?? null) : null,
        series,
      };
    });

    // Tổng mọi store (chỉ khi cùng một đơn vị tiền).
    let totals = null;
    if (!mixed) {
      const ok = stores.filter((s) => conv.get(s.id));
      const a = zero();
      const b = zero();
      for (const s of ok) {
        const c = conv.get(s.id)!;
        const x = sum(cur.filter((r) => r.storeId === s.id), c).t;
        const y = sum(prev.filter((r) => r.storeId === s.id), c).t;
        for (const k of Object.keys(a) as (keyof Totals)[]) {
          a[k] += x[k];
          b[k] += y[k];
        }
      }
      totals = headline(a, prevRange ? b : null);
    }

    // Sản phẩm bán chạy và doanh thu theo template (số chi tiết có 90 ngày gần nhất).
    const products = await this.breakdown(stores.map((s) => s.id), range, 'product');
    const listed = await this.listedProducts(stores.map((s) => s.id));
    const prodAgg = new Map<string, { storeId: string; key: string; title: string; sales: number; orders: number; units: number }>();
    for (const p of products) {
      const c = conv.get(p.storeId);
      if (!c) continue;
      const id = `${p.storeId}|${p.key}`;
      const cur2 = prodAgg.get(id) ?? { storeId: p.storeId, key: p.key, title: p.label, sales: 0, orders: 0, units: 0 };
      cur2.sales += c(p.sales, fromDate(p.day)) ?? 0;
      cur2.orders += p.orders;
      cur2.units += p.units;
      prodAgg.set(id, cur2);
    }
    const topProducts = [...prodAgg.values()]
      .sort((x, y) => y.sales - x.sales)
      .slice(0, 50)
      .map((p) => {
        const m = listed.get(`${p.storeId}|${p.key}`);
        return { title: m?.listing.title ?? p.title, storeId: p.storeId, storeName: stores.find((s) => s.id === p.storeId)?.name ?? '', sales: round2(p.sales), orders: p.orders, units: p.units, listed: !!m, listingId: m?.listingId ?? null };
      });
    const byTemplate = new Map<string, number>();
    for (const p of prodAgg.values()) {
      const m = listed.get(`${p.storeId}|${p.key}`);
      const name = m ? m.listing.templateName : NOT_LISTED;
      byTemplate.set(name, (byTemplate.get(name) ?? 0) + p.sales);
    }

    const warnings: string[] = [];
    for (const s of stores) {
      if (s.analyticsError) warnings.push(`${s.name}: chưa đồng bộ được (${s.analyticsError}). Số dừng ở lần đồng bộ cuối.`);
      else if (!s.analyticsFrom) warnings.push(`${s.name}: đang kéo số lần đầu, vài phút nữa sẽ có.`);
    }
    if (unconvertible.length) warnings.push(`Không có tỷ giá để quy đổi ${unconvertible.join(', ')} về USD; các store này không được cộng vào tổng.`);
    if (mixed) warnings.push(`Các store dùng tiền khác nhau (${currencies.join(', ')}); chọn “USD (quy đổi)” để xem tổng.`);
    const today = todayIn(stores[0]?.timezone ?? 'UTC');
    const detailFrom = fromDate(new Date(toDate(today).getTime() - (BREAKDOWN_DAYS - 1) * 86_400_000));
    if (range.from < detailFrom) warnings.push(`Sản phẩm bán chạy và doanh thu theo template chỉ tính ${BREAKDOWN_DAYS} ngày gần nhất.`);

    return {
      range,
      compareRange: prevRange,
      currency: q.currency === 'usd' ? 'USD' : mixed ? null : currencies[0] ?? null,
      days,
      totals,
      stores: storeRows,
      topProducts,
      byTemplate: [...byTemplate.entries()].map(([name, sales]) => ({ name, sales: round2(sales) })).sort((a, b) => (a.name === NOT_LISTED ? 1 : b.name === NOT_LISTED ? -1 : b.sales - a.sales)),
      warnings,
      lastSyncedAt: stores.map((s) => s.analyticsSyncedAt).filter((d): d is Date => !!d).sort((x, y) => x.getTime() - y.getTime()).at(-1) ?? null,
    };
  }

  async store(id: string, query: unknown) {
    const q = parseOrThrow(storeQuery, query);
    const s = await this.prisma.store.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Không tìm thấy store');
    const range: DayRange = { from: q.from, to: q.to };
    const prevRange = compareRange(range, q.compare);
    const cur = await this.daily([id], range);
    const prev = prevRange ? await this.daily([id], prevRange) : [];
    const same = (a: number) => a;
    const a = sum(cur, same).t;
    const b = prevRange ? sum(prev, same).t : null;
    const k = (f: (t: Totals) => number | null) => kpi(f(a), b ? f(b) : null);
    const customers = await this.breakdown([id], range, 'customer');
    const custPrev = prevRange ? await this.breakdown([id], prevRange, 'customer') : [];
    const returningShare = (rows: AnalyticsBreakdown[]) => {
      const total = rows.reduce((n, r) => n + r.orders, 0);
      const ret = rows.filter((r) => /return/i.test(r.key)).reduce((n, r) => n + r.orders, 0);
      return ratio(ret, total);
    };

    // Chuỗi thời gian (theo ngày hoặc tuần), kỳ trước canh theo vị trí.
    const bucket = (d: string) => (q.granularity === 'week' ? weekStart(d) : d);
    const series = (rows: AnalyticsDaily[], r: DayRange | null) => {
      if (!r) return [];
      const buckets = new Map<string, Totals>();
      for (const d of daysOf(r)) if (!buckets.has(bucket(d))) buckets.set(bucket(d), zero());
      for (const row of rows) {
        const t = buckets.get(bucket(fromDate(row.day)));
        if (!t) continue;
        for (const key of Object.keys(t) as (keyof Totals)[]) t[key] += row[key] as number;
      }
      return [...buckets.entries()].map(([d, t]) => ({ day: d, totalSales: round2(t.totalSales), orders: t.orders, aov: ratio(t.totalSales, t.orders), sessions: t.sessions, conversionRate: ratio(t.completedSessions, t.sessions) }));
    };

    const dim = async (dimension: string) => this.breakdown([id], range, dimension);
    const group = (rows: AnalyticsBreakdown[], metric: 'sales' | 'sessions', top: number) => {
      const m = new Map<string, { key: string; label: string; sales: number; orders: number; units: number; sessions: number; completed: number }>();
      for (const r of rows) {
        const g = m.get(r.key) ?? { key: r.key, label: r.label, sales: 0, orders: 0, units: 0, sessions: 0, completed: 0 };
        g.sales += r.sales;
        g.orders += r.orders;
        g.units += r.units;
        g.sessions += r.sessions;
        g.completed += r.completed;
        m.set(r.key, g);
      }
      const list = [...m.values()].sort((x, y) => y[metric] - x[metric]);
      const total = list.reduce((n, x) => n + x[metric], 0);
      const shown = list.slice(0, top).map((x) => ({ ...x, sales: round2(x.sales), share: ratio(x[metric], total) }));
      const rest = list.slice(top);
      if (rest.length) {
        const other = rest.reduce((n, x) => n + x[metric], 0);
        shown.push({ key: '__other', label: `Khác (${rest.length})`, sales: metric === 'sales' ? round2(other) : 0, orders: 0, units: 0, sessions: metric === 'sessions' ? other : 0, completed: 0, share: ratio(other, total) });
      }
      return shown;
    };

    const [channels, products, devices, countries, sources, landing] = await Promise.all(['channel', 'product', 'device', 'country', 'source', 'landing'].map(dim));
    const listed = await this.listedProducts([id]);
    const landingAll = group(landing!, 'sessions', 100000);
    const productAll = group(products!, 'sales', 100000);
    const listedRows = [...listed.values()].map((t) => {
      const num = t.productId!.split('/').pop()!;
      const p = productAll.find((x) => x.key === num);
      const page = t.productHandle ? landingAll.find((x) => x.key === `/products/${t.productHandle}`) : undefined;
      return {
        listingId: t.listingId,
        title: t.listing.title,
        templateName: t.listing.templateName,
        landingSessions: page?.sessions ?? 0,
        orders: p?.orders ?? 0,
        units: p?.units ?? 0,
        sales: p?.sales ?? 0,
        conversionRate: page?.sessions ? ratio(p?.orders ?? 0, page.sessions) : null,
      };
    });

    const today = todayIn(s.timezone ?? 'UTC');
    const detailFrom = fromDate(new Date(toDate(today).getTime() - (BREAKDOWN_DAYS - 1) * 86_400_000));
    const notes: string[] = [];
    if (range.from < detailFrom) notes.push(`Các bảng chi tiết (kênh, sản phẩm, traffic, trang đích, khách) chỉ tính ${BREAKDOWN_DAYS} ngày gần nhất.`);
    if (s.analyticsError) notes.push(`Chưa đồng bộ được: ${s.analyticsError}. Số dừng ở lần đồng bộ cuối.`);
    if (!s.analyticsFrom) notes.push('Đang kéo số lần đầu, vài phút nữa sẽ có.');

    return {
      store: { id: s.id, name: s.name, domain: s.domain, currency: s.currency, timezone: s.timezone, syncedAt: s.analyticsSyncedAt, syncError: s.analyticsError, shopifyAnalyticsUrl: `https://admin.shopify.com/store/${s.domain.replace(/\.myshopify\.com$/, '')}/analytics` },
      range,
      compareRange: prevRange,
      granularity: q.granularity,
      kpis: {
        totalSales: k((t) => t.totalSales),
        grossSales: k((t) => t.grossSales),
        orders: k((t) => t.orders),
        ordersFulfilled: k((t) => t.ordersFulfilled),
        aov: k((t) => ratio(t.totalSales, t.orders)),
        sessions: k((t) => t.sessions),
        conversionRate: k((t) => ratio(t.completedSessions, t.sessions)),
        returningShare: kpi(returningShare(customers), prevRange ? returningShare(custPrev) : null),
      },
      breakdown: [
        { key: 'grossSales', label: 'Doanh thu gộp' },
        { key: 'discounts', label: 'Giảm giá' },
        { key: 'returns', label: 'Trả hàng' },
        { key: 'netSales', label: 'Doanh thu thuần' },
        { key: 'shipping', label: 'Phí vận chuyển' },
        { key: 'taxes', label: 'Thuế' },
        { key: 'totalSales', label: 'Tổng doanh thu' },
      ].map((x) => ({ ...x, cur: a[x.key as keyof Totals], prev: b ? b[x.key as keyof Totals] : null, change: b ? pctChange(a[x.key as keyof Totals], b[x.key as keyof Totals]) : null })),
      series: series(cur, range),
      previousSeries: series(prev, prevRange),
      funnel: [
        { key: 'sessions', label: 'Sessions', count: a.sessions },
        { key: 'cart', label: 'Thêm vào giỏ', count: a.cartSessions },
        { key: 'checkout', label: 'Tới checkout', count: a.checkoutSessions },
        { key: 'completed', label: 'Hoàn tất đặt hàng', count: a.completedSessions },
      ].map((f) => ({ ...f, share: ratio(f.count, a.sessions) })),
      channels: group(channels!, 'sales', 5),
      products: group(products!, 'sales', 6),
      devices: group(devices!, 'sessions', 4),
      countries: group(countries!, 'sessions', 5),
      sources: group(sources!, 'sessions', 5),
      landingPages: landingAll.slice(0, 8).map((l) => ({ path: l.key, sessions: l.sessions, conversionRate: ratio(l.completed, l.sessions) })),
      customers: group(customers, 'sales', 4).map((c) => ({ ...c, label: /return/i.test(c.key) ? 'Khách quay lại' : /new|first/i.test(c.key) ? 'Khách mới' : 'Không rõ' })),
      listedProducts: listedRows.sort((x, y) => y.sales - x.sales || y.landingSessions - x.landingSessions),
      notes,
    };
  }

  /** CSV số theo ngày của một store trong khoảng. */
  async storeCsv(id: string, query: unknown): Promise<{ filename: string; csv: string }> {
    const q = parseOrThrow(storeQuery, query);
    const s = await this.prisma.store.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Không tìm thấy store');
    if (lengthOf(q) > 366) throw new BadRequestException(['Khoảng thời gian tối đa 366 ngày']);
    const rows = await this.daily([id], q);
    const head = ['Ngày', 'Tổng doanh thu', 'Doanh thu gộp', 'Giảm giá', 'Trả hàng', 'Doanh thu thuần', 'Phí vận chuyển', 'Thuế', 'Đơn hàng', 'Đơn đã giao vận chuyển', 'Sessions', 'Thêm giỏ', 'Tới checkout', 'Hoàn tất', 'Tiền tệ'];
    const byDay = new Map(rows.map((r) => [fromDate(r.day), r]));
    const lines = daysOf(q).map((d) => {
      const r = byDay.get(d);
      return [d, r?.totalSales ?? 0, r?.grossSales ?? 0, r?.discounts ?? 0, r?.returns ?? 0, r?.netSales ?? 0, r?.shipping ?? 0, r?.taxes ?? 0, r?.orders ?? 0, r?.ordersFulfilled ?? 0, r?.sessions ?? 0, r?.cartSessions ?? 0, r?.checkoutSessions ?? 0, r?.completedSessions ?? 0, s.currency ?? ''].join(',');
    });
    return { filename: `thong-ke-${s.domain.replace(/\.myshopify\.com$/, '')}-${q.from}-${q.to}.csv`, csv: [head.join(','), ...lines].join('\r\n') + '\r\n' };
  }
}
