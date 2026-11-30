import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { Prisma, Store } from '@prisma/client';
import { APP_ENV, type AppEnv } from '../common/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StoresService } from '../stores/stores.service.js';
import { addDays, todayIn, toDate } from './analytics-math.js';
import { num, ShopifyQl, type QlRow } from './shopifyql.js';

/** Lần đầu kéo 400 ngày số tổng (đủ so cùng kỳ năm trước), 90 ngày số chi tiết. */
export const CORE_BACKFILL_DAYS = 400;
export const BREAKDOWN_DAYS = 90;
/** Các lần sau chỉ kéo lại vài ngày gần nhất (đơn huỷ, hoàn tiền làm số ngày cũ thay đổi). */
export const RECENT_DAYS = 3;

interface DimensionSpec {
  dimension: string;
  from: 'sales' | 'sessions';
  by: string[];
  show: string;
  /** Khoá và nhãn từ một dòng kết quả. */
  key: (r: QlRow) => { key: string; label: string };
}

/** Các chiều phân tích; tên trường đã kiểm trên store thật. */
const DIMENSIONS: DimensionSpec[] = [
  { dimension: 'channel', from: 'sales', by: ['sales_channel'], show: 'total_sales, orders', key: (r) => ({ key: r.sales_channel ?? '(không rõ)', label: r.sales_channel ?? 'Không rõ' }) },
  { dimension: 'product', from: 'sales', by: ['product_id', 'product_title'], show: 'total_sales, orders, net_items_sold', key: (r) => ({ key: r.product_id ?? '(không rõ)', label: r.product_title ?? 'Không rõ' }) },
  { dimension: 'customer', from: 'sales', by: ['new_or_returning_customer'], show: 'total_sales, orders', key: (r) => ({ key: r.new_or_returning_customer ?? 'unknown', label: r.new_or_returning_customer ?? '' }) },
  { dimension: 'device', from: 'sessions', by: ['session_device_type'], show: 'sessions, sessions_that_completed_checkout', key: (r) => ({ key: r.session_device_type ?? 'unknown', label: r.session_device_type ?? '' }) },
  { dimension: 'country', from: 'sessions', by: ['session_country'], show: 'sessions, sessions_that_completed_checkout', key: (r) => ({ key: r.session_country ?? 'unknown', label: r.session_country ?? '' }) },
  { dimension: 'source', from: 'sessions', by: ['referrer_source'], show: 'sessions, sessions_that_completed_checkout', key: (r) => ({ key: r.referrer_source ?? 'unknown', label: r.referrer_source ?? '' }) },
  { dimension: 'landing', from: 'sessions', by: ['landing_page_path'], show: 'sessions, sessions_that_completed_checkout', key: (r) => ({ key: r.landing_page_path ?? '(không rõ)', label: r.landing_page_path ?? '' }) },
];

export interface AnalyticsSyncResult {
  storeId: string;
  ok: boolean;
  error: string | null;
  days: number;
}

/**
 * Job kéo số thống kê (mặc định 10 phút, cùng chu kỳ STORE_SYNC_MINUTES): mỗi store một lượt,
 * lưu số theo ngày vào analytics_daily / analytics_breakdowns. Màn Thống kê chỉ đọc hai bảng này,
 * nên mở màn không tốn giới hạn ShopifyQL của store.
 */
@Injectable()
export class AnalyticsSyncService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AnalyticsSyncService.name);
  private running: Promise<AnalyticsSyncResult[]> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly stores: StoresService,
    private readonly ql: ShopifyQl,
    private readonly scheduler: SchedulerRegistry,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  onApplicationBootstrap() {
    const minutes = this.env.storeSyncMinutes;
    if (!minutes || minutes <= 0) return;
    const handle = setInterval(() => void this.runAll(), minutes * 60_000);
    this.scheduler.addInterval('analytics-sync', handle);
    // Chạy ngay một lượt sau khi khởi động (để store mới có số sớm), không chặn khởi động.
    setTimeout(() => void this.runAll(), 5_000).unref();
  }

  /** Chạy cho mọi store (hoặc một store). Đang chạy thì trả lượt đang chạy, không chạy chồng. */
  runAll(storeId?: string): Promise<AnalyticsSyncResult[]> {
    if (this.running) return this.running;
    this.running = (async () => {
      const list = await this.prisma.store.findMany({ where: storeId ? { id: storeId } : {}, orderBy: { createdAt: 'asc' } });
      const out: AnalyticsSyncResult[] = [];
      for (const s of list) out.push(await this.syncStore(s));
      return out;
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  async syncStore(store: Store, now = new Date()): Promise<AnalyticsSyncResult> {
    const fail = async (error: string): Promise<AnalyticsSyncResult> => {
      await this.prisma.store.update({ where: { id: store.id }, data: { analyticsError: error } }).catch(() => undefined);
      return { storeId: store.id, ok: false, error, days: 0 };
    };
    if (store.status !== 'CONNECTED') return fail('Store mất kết nối');
    if (store.missingScopes.includes('read_reports')) return fail('Thiếu quyền read_reports để đọc thống kê');
    const tz = store.timezone ?? 'UTC';
    const today = todayIn(tz, now);
    const backfill = !store.analyticsFrom;
    const coreFrom = backfill ? addDays(today, -(CORE_BACKFILL_DAYS - 1)) : addDays(today, -(RECENT_DAYS - 1));
    const dimFrom = backfill ? addDays(today, -(BREAKDOWN_DAYS - 1)) : coreFrom;
    try {
      const { domain, token } = await this.stores.getAccessToken(store.id);
      const range = (from: string) => `SINCE ${from} UNTIL ${today}`;
      const [sales, sessions, fulfil] = await Promise.all([
        this.ql.run(domain, token, `FROM sales SHOW total_sales, orders, gross_sales, discounts, sales_reversals, net_sales, shipping_charges, taxes TIMESERIES day ${range(coreFrom)}`),
        this.ql.run(domain, token, `FROM sessions SHOW sessions, sessions_with_cart_additions, sessions_that_reached_checkout, sessions_that_completed_checkout TIMESERIES day ${range(coreFrom)}`),
        this.ql.run(domain, token, `FROM fulfillments SHOW orders_fulfilled TIMESERIES day ${range(coreFrom)}`),
      ]);
      const byDay = new Map<string, Prisma.AnalyticsDailyCreateManyInput>();
      const row = (day: string) => {
        let r = byDay.get(day);
        if (!r) {
          r = { storeId: store.id, day: toDate(day), currency: store.currency ?? 'USD', syncedAt: now };
          byDay.set(day, r);
        }
        return r;
      };
      for (const r of sales) {
        Object.assign(row(r.day!), {
          totalSales: num(r.total_sales),
          orders: num(r.orders),
          grossSales: num(r.gross_sales),
          discounts: num(r.discounts),
          returns: num(r.sales_reversals),
          netSales: num(r.net_sales),
          shipping: num(r.shipping_charges),
          taxes: num(r.taxes),
        });
      }
      for (const r of sessions) {
        Object.assign(row(r.day!), {
          sessions: num(r.sessions),
          cartSessions: num(r.sessions_with_cart_additions),
          checkoutSessions: num(r.sessions_that_reached_checkout),
          completedSessions: num(r.sessions_that_completed_checkout),
        });
      }
      for (const r of fulfil) Object.assign(row(r.day!), { ordersFulfilled: num(r.orders_fulfilled) });

      const dims: Prisma.AnalyticsBreakdownCreateManyInput[] = [];
      for (const spec of DIMENSIONS) {
        const rows = await this.ql.run(domain, token, `FROM ${spec.from} SHOW ${spec.show} GROUP BY ${spec.by.join(', ')} TIMESERIES day ${range(dimFrom)} LIMIT 100000`);
        const merged = new Map<string, Prisma.AnalyticsBreakdownCreateManyInput>();
        for (const r of rows) {
          const { key, label } = spec.key(r);
          const id = `${r.day}|${key}`;
          const cur = merged.get(id) ?? { storeId: store.id, day: toDate(r.day!), dimension: spec.dimension, key: key.slice(0, 500), label: label.slice(0, 500), sales: 0, orders: 0, units: 0, sessions: 0, completed: 0 };
          cur.sales = (cur.sales ?? 0) + num(r.total_sales);
          cur.orders = (cur.orders ?? 0) + num(r.orders);
          cur.units = (cur.units ?? 0) + num(r.net_items_sold);
          cur.sessions = (cur.sessions ?? 0) + num(r.sessions);
          cur.completed = (cur.completed ?? 0) + num(r.sessions_that_completed_checkout);
          merged.set(id, cur);
        }
        // Bỏ dòng toàn số 0 (ShopifyQL trả mọi ngày kể cả không có dữ liệu).
        dims.push(...[...merged.values()].filter((d) => d.sales || d.orders || d.units || d.sessions || d.completed));
      }

      await this.prisma.$transaction(async (tx) => {
        await tx.analyticsDaily.deleteMany({ where: { storeId: store.id, day: { gte: toDate(coreFrom), lte: toDate(today) } } });
        await tx.analyticsDaily.createMany({ data: [...byDay.values()] });
        await tx.analyticsBreakdown.deleteMany({ where: { storeId: store.id, day: { gte: toDate(dimFrom), lte: toDate(today) } } });
        for (let i = 0; i < dims.length; i += 5000) await tx.analyticsBreakdown.createMany({ data: dims.slice(i, i + 5000) });
        await tx.store.update({
          where: { id: store.id },
          data: { analyticsSyncedAt: now, analyticsError: null, ...(backfill ? { analyticsFrom: toDate(coreFrom) } : {}) },
        });
      }, { timeout: 60_000 });
      return { storeId: store.id, ok: true, error: null, days: byDay.size };
    } catch (err) {
      this.logger.warn(`Không kéo được thống kê ${store.domain}: ${(err as Error).message}`);
      return fail((err as Error).message);
    }
  }
}
