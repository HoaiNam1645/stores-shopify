import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, type IdeaProduct, type IdeaSyncRun } from '@prisma/client';
import { z } from 'zod';
import type { AuthUser } from '../auth/auth.types.js';
import { cleanDescription } from '../common/html.js';
import { parseOrThrow } from '../common/zod.js';
import { FxService } from '../analytics/fx.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LIST_IDEAS_STORE, listIdeaDetail } from './list-idea-source.js';
import { FelineError, FelineIdeasClient, normalizeDetail, type FelineProduct, type FelineProductDetail } from './feline-ideas.client.js';

const listSchema = z.object({
  q: z.string().trim().max(200).default(''),
  storeId: z.coerce.number().int().positive().optional(),
  sort: z.enum(['sold_today', 'sold_yesterday', 'sold_30d', 'sold_7d', 'per_day', 'newest', 'price_asc', 'price_desc']).default('sold_30d'),
  minSold: z.coerce.number().int().min(0).default(0),
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(48),
});

const ORDER: Record<z.output<typeof listSchema>['sort'], Prisma.IdeaProductOrderByWithRelationInput[]> = {
  sold_today: [{ soldToday: 'desc' }, { soldYesterday: 'desc' }, { sold30d: 'desc' }, { productId: 'desc' }],
  sold_yesterday: [{ soldYesterday: 'desc' }, { soldToday: 'desc' }, { sold30d: 'desc' }, { productId: 'desc' }],
  sold_30d: [{ sold30d: 'desc' }, { sold7d: 'desc' }, { productId: 'desc' }],
  sold_7d: [{ sold7d: 'desc' }, { sold30d: 'desc' }, { productId: 'desc' }],
  per_day: [{ perDay: 'desc' }, { sold30d: 'desc' }, { productId: 'desc' }],
  newest: [{ productId: 'desc' }],
  price_asc: [{ priceMin: { sort: 'asc', nulls: 'last' } }, { productId: 'desc' }],
  price_desc: [{ priceMax: { sort: 'desc', nulls: 'last' } }, { productId: 'desc' }],
};

const date = (s: string | null | undefined) => {
  if (!s) return null;
  const d = new Date(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};

@Injectable()
export class IdeasService {
  private readonly logger = new Logger(IdeasService.name);
  private running: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly feline: FelineIdeasClient,
    private readonly fx: FxService,
  ) {}

  // ------------------------------------------------------------------ đồng bộ

  /** Bắt đầu đồng bộ nền; đang có lượt chạy thì trả lượt đó, không chạy chồng. */
  async startSync(actor: AuthUser): Promise<IdeaSyncRun> {
    const current = await this.prisma.ideaSyncRun.findFirst({ where: { status: 'RUNNING' }, orderBy: { startedAt: 'desc' } });
    if (current && this.running) return current;
    if (current) {
      // Lượt RUNNING bỏ dở (máy chủ khởi động lại giữa chừng).
      await this.prisma.ideaSyncRun.update({ where: { id: current.id }, data: { status: 'FAILED', error: 'Bị ngắt (máy chủ khởi động lại)', finishedAt: new Date() } });
    }
    this.feline.assertConfigured();
    const run = await this.prisma.ideaSyncRun.create({ data: { triggeredById: actor.id } });
    this.running = this.sync(run.id).finally(() => {
      this.running = null;
    });
    return run;
  }

  /** Chờ lượt đồng bộ đang chạy (dùng trong test). */
  async waitSync(): Promise<void> {
    await this.running;
  }

  private async sync(runId: string): Promise<void> {
    const update = (data: Prisma.IdeaSyncRunUpdateInput) => this.prisma.ideaSyncRun.update({ where: { id: runId }, data });
    try {
      const now = new Date();
      const stores = await this.feline.stores();
      for (const s of stores) {
        const data = {
          storeName: s.store_name,
          shopCode: s.shop_code,
          hasToken: s.has_token,
          productCount: s.product_count ?? 0,
          liveCount: s.live_count ?? 0,
          sold30d: s.sold_30d ?? 0,
          felineSyncedAt: date(s.last_synced_at),
          syncedAt: now,
        };
        await this.prisma.ideaStore.upsert({ where: { id: s.store_id }, create: { id: s.store_id, ...data }, update: data });
      }
      await update({ stores: stores.length });

      let page = 1;
      let total = 0;
      let last = 1;
      do {
        const r = await this.feline.products(page);
        last = Math.max(1, r.meta.last_page);
        for (const p of r.data) await this.upsertProduct(p, runId);
        total += r.data.length;
        await update({ pagesDone: page, pagesTotal: last, products: total });
        page++;
      } while (page <= last);

      // Lấy đủ mọi trang mới đánh dấu sản phẩm không còn xuất hiện.
      const removed = await this.prisma.ideaProduct.updateMany({ where: { OR: [{ lastRunId: { not: runId } }, { lastRunId: null }], removed: false }, data: { removed: true } });
      await update({ status: 'SUCCEEDED', removed: removed.count, finishedAt: new Date() });
    } catch (err) {
      const message = err instanceof FelineError ? err.message : `Lỗi khi đồng bộ: ${(err as Error).message}`.slice(0, 300);
      if (!(err instanceof FelineError)) this.logger.error('Đồng bộ Ideas lỗi', err as Error);
      const run = await this.prisma.ideaSyncRun.findUnique({ where: { id: runId } });
      // Đã lưu được một phần: PARTIAL, dữ liệu cũ vẫn giữ (không đánh dấu gỡ).
      await update({ status: run && run.products > 0 ? 'PARTIAL' : 'FAILED', error: message, finishedAt: new Date() });
    }
  }

  private async upsertProduct(p: FelineProduct, runId: string) {
    const data = {
      storeName: p.store_name,
      shopCode: p.shop_code,
      title: p.title,
      status: p.status,
      image: p.image,
      priceMin: p.price_min,
      priceMax: p.price_max,
      currency: p.currency || 'USD',
      skuCount: p.sku_count ?? 0,
      soldToday: p.sold_today ?? 0,
      soldYesterday: p.sold_yesterday ?? 0,
      sold7d: p.sold_7d ?? 0,
      sold30d: p.sold_30d ?? 0,
      orders30d: p.orders_30d ?? 0,
      perDay: p.per_day ?? 0,
      felineSyncedAt: date(p.synced_at),
      lastRunId: runId,
      removed: false,
    };
    const id = { storeId: p.store_id, productId: String(p.product_id) };
    const existing = await this.prisma.ideaProduct.findUnique({ where: { storeId_productId: id }, select: { felineSyncedAt: true } });
    // Feline đã đồng bộ lại sản phẩm với TikTok → bỏ chi tiết cũ, lần mở sau lấy bản mới.
    const stale = existing?.felineSyncedAt && data.felineSyncedAt && data.felineSyncedAt > existing.felineSyncedAt;
    await this.prisma.ideaProduct.upsert({
      where: { storeId_productId: id },
      create: { ...id, ...data },
      update: { ...data, ...(stale ? { detail: Prisma.DbNull, detailSyncedAt: null } : {}) },
    });
  }

  latestRun() {
    return this.prisma.ideaSyncRun.findFirst({ orderBy: { startedAt: 'desc' } });
  }

  // ------------------------------------------------------------------ đọc

  async summary() {
    const [products, stores, agg, lastRun, lastOk] = await Promise.all([
      this.prisma.ideaProduct.count({ where: { removed: false } }),
      this.prisma.ideaProduct.groupBy({ by: ['storeId'], where: { removed: false } }),
      this.prisma.ideaProduct.aggregate({ where: { removed: false }, _sum: { sold30d: true, sold7d: true, soldToday: true, soldYesterday: true } }),
      this.latestRun(),
      this.prisma.ideaSyncRun.findFirst({ where: { status: { in: ['SUCCEEDED', 'PARTIAL'] } }, orderBy: { startedAt: 'desc' } }),
    ]);
    // Bán chạy nhất hôm nay; hôm nay chưa có đơn thì lấy theo hôm qua.
    const top = await this.prisma.ideaProduct.findFirst({ where: { removed: false, OR: [{ soldToday: { gt: 0 } }, { soldYesterday: { gt: 0 } }] }, orderBy: ORDER.sold_today });
    return {
      team: this.feline.team,
      products,
      storesWithProducts: stores.length,
      totalStores: await this.prisma.ideaStore.count(),
      sold30d: agg._sum.sold30d ?? 0,
      sold7d: agg._sum.sold7d ?? 0,
      soldToday: agg._sum.soldToday ?? 0,
      soldYesterday: agg._sum.soldYesterday ?? 0,
      top: top ? { storeId: top.storeId, productId: top.productId, title: top.title, soldToday: top.soldToday, soldYesterday: top.soldYesterday } : null,
      lastRun,
      lastSyncedAt: lastOk?.finishedAt ?? null,
    };
  }

  async stores() {
    const [stores, counts] = await Promise.all([
      this.prisma.ideaStore.findMany({ orderBy: [{ sold30d: 'desc' }, { id: 'asc' }] }),
      this.prisma.ideaProduct.groupBy({ by: ['storeId'], where: { removed: false }, _count: { _all: true } }),
    ]);
    const local = new Map(counts.map((c) => [c.storeId, c._count._all]));
    return stores.map((s) => ({ ...s, localProducts: local.get(s.id) ?? 0, name: s.storeName || s.shopCode }));
  }

  async list(query: unknown) {
    const q = parseOrThrow(listSchema, query);
    const where: Prisma.IdeaProductWhereInput = {
      removed: false,
      ...(q.storeId ? { storeId: q.storeId } : {}),
      ...(q.minSold ? { sold30d: { gte: q.minSold } } : {}),
      ...(q.q ? { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { productId: q.q }] } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.ideaProduct.count({ where }),
      this.prisma.ideaProduct.findMany({ where, orderBy: ORDER[q.sort], skip: (q.page - 1) * q.perPage, take: q.perPage, omit: { detail: true } }),
    ]);
    return {
      data: rows.map((r) => ({ ...r, storeName: r.storeName || r.shopCode, hasDetail: !!r.detailSyncedAt })),
      meta: { total, page: q.page, perPage: q.perPage, lastPage: Math.max(1, Math.ceil(total / q.perPage)) },
    };
  }

  /** Chi tiết: lấy từ DB; chưa có (hoặc refresh) thì gọi Feline rồi lưu lại. */
  async detail(storeId: number, productId: string, refresh = false) {
    if (storeId === LIST_IDEAS_STORE) return this.listIdea(productId);
    const row = await this.prisma.ideaProduct.findUnique({ where: { storeId_productId: { storeId, productId } } });
    if (!row) throw new NotFoundException('Không tìm thấy sản phẩm (thử đồng bộ lại)');
    let detail = row.detail ? normalizeDetail(row.detail as unknown as FelineProductDetail) : null;
    let fetchedAt = row.detailSyncedAt;
    if (!detail || refresh) {
      try {
        const d = await this.feline.product(storeId, productId, refresh);
        detail = normalizeDetail({ ...d, descriptionHtml: cleanDescription(d.descriptionHtml) });
        fetchedAt = new Date();
        await this.prisma.ideaProduct.update({
          where: { storeId_productId: { storeId, productId } },
          data: {
            detail: detail as unknown as Prisma.InputJsonValue,
            detailSyncedAt: fetchedAt,
            title: d.title,
            soldToday: d.sales?.sold_today ?? row.soldToday,
            soldYesterday: d.sales?.sold_yesterday ?? row.soldYesterday,
            sold7d: d.sales?.sold_7d ?? row.sold7d,
            sold30d: d.sales?.sold_30d ?? row.sold30d,
            image: d.images?.[0] ?? row.image,
            skuCount: d.variants?.length ?? row.skuCount,
          },
        });
      } catch (err) {
        if (err instanceof FelineError && detail) {
          // Làm mới lỗi nhưng đã có bản lưu: trả bản lưu kèm cảnh báo.
          return this.view(row, detail, fetchedAt, [`Không làm mới được: ${err.message}`]);
        }
        if (err instanceof FelineError) throw new NotFoundException(err.message);
        throw err;
      }
    }
    return this.view(row, detail, fetchedAt, []);
  }

  /** Sản phẩm List Ideas (đã cào) dạng chi tiết Ideas; giá quy đổi về USD theo tỷ giá hôm nay. */
  private async listIdea(listingId: string) {
    const row = await this.prisma.listIdeaProduct.findUnique({ where: { listingId }, include: { shop: { select: { name: true, title: true } } } });
    if (!row) throw new NotFoundException('Không tìm thấy sản phẩm ở List Ideas');
    const today = new Date().toISOString().slice(0, 10);
    const currency = (row.currency || 'USD').toUpperCase();
    const conv = await this.fx.converter(currency, today, today);
    const usd = (a: number | null) => {
      if (a === null || !conv || a <= 0) return null;
      const v = conv(a, today);
      return v === null ? null : Math.round(v * 100) / 100;
    };
    const d = listIdeaDetail(row, usd);
    const prices = d.variants.map((v) => v.price).filter((p): p is number => p !== null);
    const warnings: string[] = [];
    if (currency !== 'USD') {
      warnings.push(
        conv
          ? `Giá gốc ${row.price.toLocaleString('en-US')} ${currency} đã quy đổi sang USD theo tỷ giá hôm nay (≈ ${prices.length ? Math.min(...prices) : '?'} USD)`
          : `Không quy đổi được ${currency} sang USD: nhập giá tay`,
      );
    }
    const raw = Array.isArray(row.variants) ? row.variants.length : 0;
    if (row.hasVariations && !raw) warnings.push('Sản phẩm gốc có nhiều lựa chọn nhưng chỉ biết giá thấp nhất: mọi biến thể dùng giá này, kiểm tra lại bảng giá');
    return {
      storeId: LIST_IDEAS_STORE,
      storeName: row.shop?.name || row.shopId,
      shopCode: row.shopId,
      productId: row.listingId,
      status: 'ACTIVE',
      currency: 'USD',
      title: d.title,
      descriptionHtml: d.descriptionHtml ?? '',
      images: d.images,
      sizeChart: d.size_chart,
      category: d.category,
      brand: d.brand,
      options: d.options,
      variants: d.variants,
      package: d.package,
      sales: { soldToday: 0, soldYesterday: 0, sold7d: 0, sold30d: 0, orders30d: 0, perDay: 0 },
      priceMin: prices.length ? Math.min(...prices) : null,
      priceMax: prices.length ? Math.max(...prices) : null,
      inventory: 0,
      felineSyncedAt: null,
      fetchedAt: row.syncedAt,
      warnings,
    };
  }

  private view(row: IdeaProduct, d: FelineProductDetail, fetchedAt: Date | null, extra: string[]) {
    const skus = d.variants.map((v) => v.sku).filter((s): s is string => !!s);
    const dup = skus.length - new Set(skus).size;
    const prices = d.variants.map((v) => v.price).filter((p): p is number => p !== null);
    return {
      storeId: row.storeId,
      storeName: row.storeName || row.shopCode,
      shopCode: row.shopCode,
      productId: row.productId,
      status: row.status,
      currency: row.currency,
      title: d.title,
      descriptionHtml: d.descriptionHtml ?? '',
      images: d.images ?? [],
      sizeChart: d.size_chart,
      category: d.category,
      brand: d.brand,
      options: d.options ?? [],
      variants: d.variants ?? [],
      package: d.package,
      sales: {
        soldToday: d.sales?.sold_today ?? row.soldToday,
        soldYesterday: d.sales?.sold_yesterday ?? row.soldYesterday,
        sold7d: d.sales?.sold_7d ?? row.sold7d,
        sold30d: d.sales?.sold_30d ?? row.sold30d,
        orders30d: row.orders30d,
        perDay: row.perDay,
      },
      priceMin: prices.length ? Math.min(...prices) : row.priceMin,
      priceMax: prices.length ? Math.max(...prices) : row.priceMax,
      inventory: d.variants.reduce((n, v) => n + (v.inventory ?? 0), 0),
      felineSyncedAt: d.synced_at,
      fetchedAt,
      warnings: [...(d.warnings ?? []), ...(dup ? [`${dup} biến thể dùng SKU trùng nhau (seller SKU trên TikTok); khi đăng Shopify cần SKU riêng`] : []), ...extra],
    };
  }
}
