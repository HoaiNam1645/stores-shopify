import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { ListIdeaProduct, ListIdeaShop as ShopRow } from '@prisma/client';
import { z } from 'zod';
import type { AuthUser } from '../auth/auth.types.js';
import { parseOrThrow } from '../common/zod.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ListIdeasClient, type RawListing, type RawReview } from './list-ideas.client.js';
import { ageDays, favPerDay, parseLookup, recentCount, toItem, toShop, type IdeaItem, type IdeaShop, type LookupInput } from './list-ideas.js';
import { importKey, importSchema, shopifyShopId, toRow } from './shopify-import.js';

export const PAGE_SIZE = 48;
/** Số sản phẩm tối đa mỗi lần cào. */
export const MAX_CRAWL = 500;
/** Lấy đánh giá song song khi cào (mỗi sản phẩm một lần gọi). */
const REVIEW_CONCURRENCY = 8;
/** Cào một sản phẩm: lưu tối đa chừng này đánh giá (10 trang nguồn). */
const REVIEW_MAX = 1000;

/** Đánh giá hiển thị: ảnh chỉ nhận link https. */
function reviewOf(r: RawReview) {
  const text = r.review?.trim() || null;
  const image = typeof r.image_url_fullxfull === 'string' && r.image_url_fullxfull.startsWith('https://') ? r.image_url_fullxfull : null;
  return { rating: typeof r.rating === 'number' ? r.rating : null, text, language: r.language || null, image, postedAt: r.created_timestamp ? new Date(r.created_timestamp * 1000) : null };
}

const sortSchema = z.enum(['relevance', 'newest', 'price_asc', 'price_desc']);

const lookupSchema = z.object({
  q: z.string().trim().min(1, 'Nhập từ khoá, link sản phẩm hoặc link shop').max(500),
  offset: z.number().int().min(0).max(10_000).default(0),
  sort: sortSchema.optional(),
  minPrice: z.number().min(0).max(100_000).optional(),
  maxPrice: z.number().min(0).max(100_000).optional(),
});

const crawlSchema = z.object({
  q: z.string().trim().min(1, 'Nhập từ khoá, link sản phẩm hoặc link shop').max(500),
  /** Số sản phẩm muốn cào (từ khoá, shop). */
  limit: z.number().int().min(1).max(MAX_CRAWL, `Tối đa ${MAX_CRAWL} sản phẩm mỗi lần cào`).default(100),
  sort: sortSchema.optional(),
  /** Lấy thêm đánh giá (tổng, 30 ngày) cho từng sản phẩm: chậm hơn. */
  withReviews: z.boolean().default(true),
});

/** Sản phẩm trả về giao diện: thêm tuổi và "đang lên" (yêu thích mỗi ngày). */
function view(i: IdeaItem & { reviewCount?: number | null; reviews30d?: number | null }) {
  return {
    listingId: i.listingId,
    shopId: i.shopId,
    shopName: i.shopName,
    title: i.title,
    url: i.url,
    price: i.price,
    currency: i.currency,
    image: i.image,
    favorites: i.favorites,
    hasVariations: i.hasVariations,
    personalizable: i.personalizable,
    listedAt: i.listedAt,
    ageDays: ageDays(i.listedAt),
    favPerDay: favPerDay(i.favorites, i.listedAt),
    reviewCount: i.reviewCount ?? null,
    reviews30d: i.reviews30d ?? null,
    source: 'market' as string,
    priceMax: null as number | null,
    compareAt: null as number | null,
    variantCount: null as number | null,
    productType: null as string | null,
  };
}

function shopView(s: IdeaShop) {
  return { ...s, ageDays: ageDays(s.openedAt) };
}

/** Bản đã lưu → cùng dạng với kết quả tra cứu. */
function rowView(p: ListIdeaProduct & { shop: ShopRow | null }) {
  const base = view({
    listingId: p.listingId,
    shopId: p.shopId,
    shopName: p.shop?.name ?? null,
    title: p.title,
    description: p.description,
    url: p.url,
    price: p.price,
    currency: p.currency,
    image: p.image,
    images: (p.images as string[]) ?? [],
    favorites: p.favorites,
    tags: p.tags,
    hasVariations: p.hasVariations,
    personalizable: p.personalizable,
    listedAt: p.listedAt,
    reviewCount: p.reviewCount,
    reviews30d: p.reviews30d,
  });
  return { ...base, source: p.source, priceMax: p.priceMax, compareAt: p.compareAt, variantCount: p.variantCount, productType: p.productType };
}

/** Mỗi nguồn (từ khoá, shop, sản phẩm) một bản cào: cào lại thì cập nhật bản đó. */
function crawlKey(input: LookupInput): string {
  if (input.kind === 'listing') return `listing:${input.id}`;
  if (input.kind === 'shop') return `shop:${input.name.toLowerCase()}`;
  return `search:${input.keywords.toLowerCase().replace(/\s+/g, ' ').trim()}`;
}

function parseOrFail(q: string): LookupInput {
  const input = parseLookup(q);
  if (!input) throw new BadRequestException(['Không nhận ra link này. Dán link sản phẩm, link shop, link trang tìm kiếm hoặc gõ từ khoá']);
  return input;
}

@Injectable()
export class ListIdeasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly client: ListIdeasClient,
  ) {}

  private async savedSummary(key: string) {
    const c = await this.prisma.listIdeaCrawl.findUnique({ where: { key }, select: { id: true, count: true, crawledAt: true } });
    return c ?? null;
  }

  /**
   * Tra cứu chỉ để xem (không lưu): từ khoá, link/mã sản phẩm, link/tên shop.
   * Kèm thông tin lần cào trước của cùng nguồn (nếu có).
   */
  async lookup(body: unknown) {
    const b = parseOrThrow(lookupSchema, body);
    const input = parseOrFail(b.q);
    this.client.assertConfigured();
    const saved = await this.savedSummary(crawlKey(input));

    if (input.kind === 'listing') {
      const raw = await this.client.listing(input.id);
      const shop = raw.shop ? toShop(raw.shop) : null;
      return { kind: 'listing' as const, query: input.id, shop: shop && shopView(shop), items: [view(toItem(raw))], total: 1, nextOffset: null, saved };
    }

    if (input.kind === 'shop') {
      const shop = await this.findShop(input.name);
      const page = await this.client.shopListings(shop.shopId, { limit: PAGE_SIZE, offset: b.offset, sort: b.sort ?? 'newest' });
      const full = await this.withImages(page.results);
      return { kind: 'shop' as const, query: shop.name, shop: shopView(shop), items: full.map((r) => view(toItem(r))), total: page.count, nextOffset: b.offset + PAGE_SIZE < page.count ? b.offset + PAGE_SIZE : null, saved };
    }

    const page = await this.client.search(input.keywords, { limit: PAGE_SIZE, offset: b.offset, sort: b.sort ?? 'relevance', minPrice: b.minPrice, maxPrice: b.maxPrice });
    const full = await this.withImages(page.results);
    return { kind: 'search' as const, query: input.keywords, shop: null, items: full.map((r) => view(toItem(r))), total: page.count, nextOffset: b.offset + PAGE_SIZE < page.count ? b.offset + PAGE_SIZE : null, saved };
  }

  private async findShop(name: string): Promise<IdeaShop> {
    const found = await this.client.findShops(name);
    const exact = found.results.find((s) => s.shop_name.toLowerCase() === name.toLowerCase());
    if (!exact) throw new NotFoundException(`Không tìm thấy shop “${name}”`);
    return toShop(exact);
  }

  /** Kết quả tìm không kèm ảnh/shop: lấy lại theo lô (giữ thứ tự). */
  private async withImages(rows: RawListing[]): Promise<RawListing[]> {
    if (!rows.length) return [];
    const out: RawListing[] = [];
    for (let i = 0; i < rows.length; i += 100) {
      const chunk = rows.slice(i, i + 100);
      const batch = await this.client.listings(chunk.map((r) => String(r.listing_id)));
      const byId = new Map(batch.results.map((r) => [r.listing_id, r]));
      out.push(...chunk.map((r) => byId.get(r.listing_id) ?? r));
    }
    return out;
  }

  // -------------------------------------------------------------------- cào

  /**
   * Cào đã xác nhận: lấy tới `limit` sản phẩm của từ khoá/shop (hoặc một sản phẩm), kèm đánh giá nếu chọn,
   * lưu shop + sản phẩm và gom vào một bản cào theo nguồn (cào lại cùng nguồn thì thay danh sách).
   */
  async crawl(body: unknown, actor: AuthUser) {
    const b = parseOrThrow(crawlSchema, body);
    const input = parseOrFail(b.q);
    this.client.assertConfigured();

    let rows: RawListing[];
    let total: number;
    let query: string;
    let shop: IdeaShop | null = null;
    if (input.kind === 'listing') {
      rows = [await this.client.listing(input.id)];
      total = 1;
      query = input.id;
    } else if (input.kind === 'shop') {
      shop = await this.findShop(input.name);
      query = shop.name;
      ({ rows, total } = await this.collect((offset, limit) => this.client.shopListings(shop!.shopId, { limit, offset, sort: b.sort ?? 'newest' }), b.limit));
    } else {
      query = input.keywords;
      ({ rows, total } = await this.collect((offset, limit) => this.client.search(input.keywords, { limit, offset, sort: b.sort ?? 'relevance' }), b.limit));
    }
    rows = await this.withImages(rows);
    if (shop) await this.saveShop(shop);
    await this.save(rows);

    // Một sản phẩm cụ thể: lưu toàn bộ đánh giá (cả nội dung và ảnh); từ khoá / shop: chỉ đếm.
    if (input.kind === 'listing') await this.saveReviews(String(rows[0]!.listing_id));
    else if (b.withReviews) await this.fetchReviews(rows.map((r) => String(r.listing_id)));

    const ids = [...new Set(rows.map((r) => String(r.listing_id)))];
    const key = crawlKey(input);
    const now = new Date();
    const crawl = await this.prisma.$transaction(async (tx) => {
      const c = await tx.listIdeaCrawl.upsert({
        where: { key },
        create: { key, kind: input.kind, query, shopId: shop?.shopId ?? null, total, count: ids.length, withReviews: b.withReviews, createdById: actor.id, crawledAt: now },
        update: { query, shopId: shop?.shopId ?? null, total, count: ids.length, withReviews: b.withReviews, createdById: actor.id, crawledAt: now },
      });
      await tx.listIdeaCrawlItem.deleteMany({ where: { crawlId: c.id } });
      await tx.listIdeaCrawlItem.createMany({ data: ids.map((listingId, position) => ({ crawlId: c.id, listingId, position })) });
      return c;
    });
    return { crawl: await this.crawlSummary(crawl.id) };
  }

  /** Lấy liên tiếp từng trang 100 tới khi đủ `limit` hoặc hết. */
  private async collect(fetchPage: (offset: number, limit: number) => Promise<{ count: number; results: RawListing[] }>, limit: number) {
    const rows: RawListing[] = [];
    let total = 0;
    for (let offset = 0; rows.length < limit; offset += 100) {
      const page = await fetchPage(offset, Math.min(100, limit - rows.length));
      total = page.count;
      rows.push(...page.results);
      if (!page.results.length || offset + 100 >= page.count) break;
    }
    return { rows: rows.slice(0, limit), total };
  }

  private async fetchReviews(ids: string[]) {
    const queue = [...ids];
    const worker = async () => {
      for (let id = queue.shift(); id; id = queue.shift()) {
        try {
          const r = await this.client.reviews(id);
          await this.prisma.listIdeaProduct.update({ where: { listingId: id }, data: { reviewCount: r.count, reviews30d: recentCount(r.results.map((x) => x.created_timestamp)), detailSyncedAt: new Date() } });
        } catch {
          // Thiếu đánh giá một sản phẩm: bỏ qua, phần còn lại vẫn lưu.
        }
      }
    };
    await Promise.all(Array.from({ length: REVIEW_CONCURRENCY }, worker));
  }

  /** Mọi đánh giá của một sản phẩm (tối đa REVIEW_MAX), mới nhất trước. */
  private async allReviews(listingId: string) {
    const first = await this.client.reviews(listingId, 100, 0);
    const all = [...first.results];
    for (let offset = 100; offset < Math.min(first.count, REVIEW_MAX) && all.length === offset; offset += 100) {
      all.push(...(await this.client.reviews(listingId, 100, offset)).results);
    }
    return { count: first.count, results: all.slice(0, REVIEW_MAX) };
  }

  /** Lưu (thay) toàn bộ đánh giá của sản phẩm; lỗi nguồn thì bỏ qua, sản phẩm vẫn được lưu. */
  private async saveReviews(listingId: string) {
    let r: { count: number; results: RawReview[] };
    try {
      r = await this.allReviews(listingId);
    } catch {
      return;
    }
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.listIdeaReview.deleteMany({ where: { listingId } }),
      this.prisma.listIdeaReview.createMany({ data: r.results.map((x, position) => ({ listingId, position, ...reviewOf(x) })) }),
      this.prisma.listIdeaProduct.update({ where: { listingId }, data: { reviewCount: r.count, reviews30d: recentCount(r.results.map((x) => x.created_timestamp)), detailSyncedAt: now, reviewsSavedAt: now } }),
    ]);
  }

  private async saveShop(s: IdeaShop) {
    const data = { name: s.name, title: s.title, url: s.url, iconUrl: s.iconUrl, currency: s.currency, soldCount: s.soldCount, reviewCount: s.reviewCount, reviewAverage: s.reviewAverage, activeCount: s.activeCount, openedAt: s.openedAt, syncedAt: new Date() };
    await this.prisma.listIdeaShop.upsert({ where: { shopId: s.shopId }, create: { shopId: s.shopId, ...data }, update: data });
  }

  private async save(rows: RawListing[]) {
    const shops = new Map<string, IdeaShop>();
    for (const r of rows) if (r.shop) shops.set(String(r.shop_id), toShop(r.shop));
    for (const s of shops.values()) await this.saveShop(s);
    // Sản phẩm thiếu thông tin shop: tạo shop tối thiểu theo id, không ghi đè shop đã có.
    for (const id of new Set(rows.filter((r) => !r.shop).map((r) => String(r.shop_id)))) {
      if (!shops.has(id)) await this.prisma.listIdeaShop.upsert({ where: { shopId: id }, create: { shopId: id, name: id }, update: {} });
    }
    for (const r of rows) {
      const i = toItem(r);
      const data = { shopId: i.shopId, title: i.title, description: i.description, url: i.url, price: i.price, currency: i.currency, image: i.image, images: i.images, favorites: i.favorites, tags: i.tags, hasVariations: i.hasVariations, personalizable: i.personalizable, listedAt: i.listedAt, syncedAt: new Date() };
      await this.prisma.listIdeaProduct.upsert({ where: { listingId: i.listingId }, create: { listingId: i.listingId, ...data }, update: data });
    }
  }

  private async crawlSummary(id: string) {
    const c = await this.prisma.listIdeaCrawl.findUniqueOrThrow({ where: { id }, include: { createdBy: { select: { id: true, name: true } } } });
    const shop = c.shopId ? await this.prisma.listIdeaShop.findUnique({ where: { shopId: c.shopId } }) : null;
    return { id: c.id, source: c.source, kind: c.kind, query: c.query, total: c.total, count: c.count, withReviews: c.withReviews, crawledAt: c.crawledAt, createdBy: c.createdBy, shop: shop && shopView({ ...shop, title: shop.title, url: shop.url, iconUrl: shop.iconUrl, currency: shop.currency }) };
  }

  /**
   * Lưu dữ liệu store Shopify do trình duyệt người dùng đã đọc (store chặn IP máy chủ, nên không đọc từ server).
   * Mỗi nguồn (store / collection / sản phẩm) một bản cào; cào lại thì thay danh sách.
   */
  async importShopify(body: unknown, actor: AuthUser) {
    const b = parseOrThrow(importSchema, body);
    if (b.kind === 'collection' && !b.collection) throw new BadRequestException(['Thiếu collection']);
    const shopId = shopifyShopId(b.domain);
    const shopData = { source: 'shopify', name: b.shop.name, title: null, url: `https://${b.domain}`, iconUrl: null, currency: b.shop.currency, activeCount: b.shop.productCount, syncedAt: new Date() };
    await this.prisma.listIdeaShop.upsert({ where: { shopId }, create: { shopId, ...shopData }, update: shopData });
    const rows = b.items.map((i) => toRow(i, b));
    for (const r of rows) {
      const { listingId, ...data } = r;
      await this.prisma.listIdeaProduct.upsert({ where: { listingId }, create: { listingId, ...data, syncedAt: new Date() }, update: { ...data, syncedAt: new Date() } });
    }
    const ids = [...new Set(rows.map((r) => r.listingId))];
    const key = importKey({ ...b, handle: b.items[0]!.handle });
    const query = b.kind === 'shop' ? b.shop.name : b.kind === 'collection' ? `${b.shop.name} / ${b.collectionTitle || b.collection}` : b.items[0]!.title;
    const now = new Date();
    const crawl = await this.prisma.$transaction(async (tx) => {
      const data = { source: 'shopify', kind: b.kind, query: query.slice(0, 500), shopId, total: b.kind === 'listing' ? 1 : b.total, withReviews: false, createdById: actor.id, crawledAt: now };
      const c = await tx.listIdeaCrawl.upsert({ where: { key }, create: { key, ...data }, update: data });
      let start = 0;
      if (b.append) {
        const have = await tx.listIdeaCrawlItem.findMany({ where: { crawlId: c.id }, select: { listingId: true } });
        const seen = new Set(have.map((h) => h.listingId));
        if (have.length + ids.filter((id) => !seen.has(id)).length > 500) throw new BadRequestException(['Tối đa 500 sản phẩm mỗi lần cào']);
        start = have.length;
        ids.splice(0, ids.length, ...ids.filter((id) => !seen.has(id)));
      } else {
        await tx.listIdeaCrawlItem.deleteMany({ where: { crawlId: c.id } });
      }
      await tx.listIdeaCrawlItem.createMany({ data: ids.map((listingId, i) => ({ crawlId: c.id, listingId, position: start + i })) });
      const count = await tx.listIdeaCrawlItem.count({ where: { crawlId: c.id } });
      return tx.listIdeaCrawl.update({ where: { id: c.id }, data: { count } });
    });
    return { crawl: await this.crawlSummary(crawl.id) };
  }

  /** Bản cào trước của một nguồn Shopify (để báo "đã cào" khi xem trước). */
  async savedShopify(q: { kind?: string; domain?: string; collection?: string; handle?: string }) {
    if (!q.domain || !['shop', 'collection', 'listing'].includes(q.kind ?? '')) return { saved: null };
    const key = importKey({ kind: q.kind as 'shop', domain: q.domain.toLowerCase(), collection: q.collection, handle: q.handle });
    return { saved: await this.savedSummary(key) };
  }

  /** Các lần cào (cả team dùng chung), mới nhất trước. */
  async crawls() {
    const rows = await this.prisma.listIdeaCrawl.findMany({
      orderBy: { crawledAt: 'desc' },
      take: 200,
      include: { createdBy: { select: { id: true, name: true } }, items: { orderBy: { position: 'asc' }, take: 4, select: { product: { select: { image: true } } } } },
    });
    const shopIds = [...new Set(rows.map((c) => c.shopId).filter((x): x is string => !!x))];
    const shops = new Map((await this.prisma.listIdeaShop.findMany({ where: { shopId: { in: shopIds } }, select: { shopId: true, name: true, url: true } })).map((s) => [s.shopId, s]));
    return rows.map((c) => ({ id: c.id, source: c.source, shopName: (c.shopId && shops.get(c.shopId)?.name) || null, shopUrl: (c.shopId && shops.get(c.shopId)?.url) || null, kind: c.kind, query: c.query, total: c.total, count: c.count, withReviews: c.withReviews, crawledAt: c.crawledAt, createdBy: c.createdBy, thumbs: c.items.map((i) => i.product.image).filter(Boolean) }));
  }

  /** Sản phẩm đã cào của một lần cào, từ dữ liệu đã lưu (không gọi nguồn). */
  async crawlItems(id: string) {
    const items = await this.prisma.listIdeaCrawlItem.findMany({ where: { crawlId: id }, orderBy: { position: 'asc' }, include: { product: { include: { shop: true } } } });
    const exists = await this.prisma.listIdeaCrawl.count({ where: { id } });
    if (!exists) throw new NotFoundException('Không tìm thấy lần cào');
    return { crawl: await this.crawlSummary(id), items: items.map((i) => rowView(i.product)) };
  }

  /** Xoá một lần cào (Admin hoặc người cào). Sản phẩm không còn thuộc lần cào nào thì xoá theo. */
  async deleteCrawl(id: string, actor: AuthUser) {
    const c = await this.prisma.listIdeaCrawl.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Không tìm thấy lần cào');
    if (actor.role !== 'ADMIN' && c.createdById !== actor.id) throw new ForbiddenException('Chỉ người cào hoặc Admin được xoá');
    await this.prisma.listIdeaCrawl.delete({ where: { id } });
    await this.prisma.listIdeaProduct.deleteMany({ where: { crawlItems: { none: {} } } });
    await this.prisma.listIdeaShop.deleteMany({ where: { products: { none: {} } } });
  }

  /** Chi tiết một sản phẩm (chỉ xem): ảnh, shop, đánh giá. Sản phẩm đã cào thì cập nhật số đánh giá. */
  async detail(listingId: string) {
    if (!/^\d{5,15}$/.test(listingId)) throw new NotFoundException('Mã sản phẩm không hợp lệ');
    this.client.assertConfigured();
    const raw = await this.client.listing(listingId);
    const item = toItem(raw);
    let reviewCount: number | null = null;
    let reviews30d: number | null = null;
    let live: RawReview[] = [];
    try {
      const r = await this.client.reviews(listingId);
      reviewCount = r.count;
      reviews30d = recentCount(r.results.map((x) => x.created_timestamp));
      live = r.results;
      await this.prisma.listIdeaProduct.updateMany({ where: { listingId }, data: { reviewCount, reviews30d, detailSyncedAt: new Date() } });
    } catch {
      // Không lấy được đánh giá: vẫn hiện phần còn lại.
    }
    // Đã cào sản phẩm này: đánh giá đầy đủ đã lưu; chưa cào: 100 đánh giá mới nhất từ nguồn.
    const saved = await this.prisma.listIdeaProduct.findUnique({ where: { listingId }, select: { reviewsSavedAt: true } });
    const reviews = saved?.reviewsSavedAt
      ? (await this.prisma.listIdeaReview.findMany({ where: { listingId }, orderBy: { position: 'asc' } })).map(({ rating, text, language, image, postedAt }) => ({ rating, text, language, image, postedAt }))
      : live.map(reviewOf);
    return {
      ...view({ ...item, reviewCount, reviews30d }),
      reviews,
      reviewsSavedAt: saved?.reviewsSavedAt ?? null,
      description: item.description,
      images: item.images,
      tags: item.tags,
      shop: raw.shop ? shopView(toShop(raw.shop)) : null,
    };
  }
}
