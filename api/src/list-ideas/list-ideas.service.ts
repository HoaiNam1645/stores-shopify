import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { parseOrThrow } from '../common/zod.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ListIdeasClient, type RawListing, type SearchSort } from './list-ideas.client.js';
import { ageDays, favPerDay, parseLookup, recentCount, toItem, toShop, type IdeaItem, type IdeaShop } from './list-ideas.js';

export const PAGE_SIZE = 48;

const lookupSchema = z.object({
  q: z.string().trim().min(1, 'Nhập từ khoá, link sản phẩm hoặc link shop').max(500),
  offset: z.number().int().min(0).max(10_000).default(0),
  sort: z.enum(['relevance', 'newest', 'price_asc', 'price_desc']).optional(),
  minPrice: z.number().min(0).max(100_000).optional(),
  maxPrice: z.number().min(0).max(100_000).optional(),
});

/** Sản phẩm trả về giao diện: thêm tuổi và "đang lên" (yêu thích mỗi ngày). */
function view(i: IdeaItem) {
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
  };
}

function shopView(s: IdeaShop) {
  return { ...s, ageDays: ageDays(s.openedAt) };
}

@Injectable()
export class ListIdeasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly client: ListIdeasClient,
  ) {}

  /**
   * Tra cứu theo ô nhập: từ khoá (tìm), link/mã sản phẩm (một sản phẩm), link/tên shop (sản phẩm đang bán của shop).
   * Kết quả lưu lại (shop, sản phẩm) để mở chi tiết, theo dõi và đăng sau này.
   */
  async lookup(body: unknown) {
    const b = parseOrThrow(lookupSchema, body);
    const input = parseLookup(b.q);
    if (!input) throw new BadRequestException(['Không nhận ra link này. Dán link sản phẩm, link shop, link trang tìm kiếm hoặc gõ từ khoá']);
    this.client.assertConfigured();

    if (input.kind === 'listing') {
      const raw = await this.client.listing(input.id);
      const item = toItem(raw);
      const shop = raw.shop ? toShop(raw.shop) : null;
      await this.save([raw]);
      return { kind: 'listing' as const, query: input.id, shop: shop && shopView(shop), items: [view(item)], total: 1, nextOffset: null };
    }

    if (input.kind === 'shop') {
      const found = await this.client.findShops(input.name);
      const exact = found.results.find((s) => s.shop_name.toLowerCase() === input.name.toLowerCase());
      if (!exact) throw new NotFoundException(`Không tìm thấy shop “${input.name}”`);
      const shop = toShop(exact);
      const sort: SearchSort = b.sort ?? 'newest';
      const page = await this.client.shopListings(shop.shopId, { limit: PAGE_SIZE, offset: b.offset, sort });
      const full = await this.withImages(page.results);
      await this.saveShop(shop);
      await this.save(full);
      return { kind: 'shop' as const, query: shop.name, shop: shopView(shop), items: full.map((r) => view(toItem(r))), total: page.count, nextOffset: b.offset + PAGE_SIZE < page.count ? b.offset + PAGE_SIZE : null };
    }

    const sort: SearchSort = b.sort ?? 'relevance';
    const page = await this.client.search(input.keywords, { limit: PAGE_SIZE, offset: b.offset, sort, minPrice: b.minPrice, maxPrice: b.maxPrice });
    const full = await this.withImages(page.results);
    await this.save(full);
    return { kind: 'search' as const, query: input.keywords, shop: null, items: full.map((r) => view(toItem(r))), total: page.count, nextOffset: b.offset + PAGE_SIZE < page.count ? b.offset + PAGE_SIZE : null };
  }

  /** Kết quả tìm không kèm ảnh/shop: lấy lại theo lô (giữ thứ tự). */
  private async withImages(rows: RawListing[]): Promise<RawListing[]> {
    if (!rows.length) return [];
    const batch = await this.client.listings(rows.map((r) => String(r.listing_id)));
    const byId = new Map(batch.results.map((r) => [r.listing_id, r]));
    return rows.map((r) => byId.get(r.listing_id) ?? r);
  }

  private async saveShop(s: IdeaShop) {
    const data = { name: s.name, title: s.title, url: s.url, iconUrl: s.iconUrl, currency: s.currency, soldCount: s.soldCount, reviewCount: s.reviewCount, reviewAverage: s.reviewAverage, activeCount: s.activeCount, openedAt: s.openedAt, syncedAt: new Date() };
    await this.prisma.listIdeaShop.upsert({ where: { shopId: s.shopId }, create: { shopId: s.shopId, ...data }, update: data });
  }

  private async save(rows: RawListing[]) {
    const shops = new Map<string, IdeaShop>();
    for (const r of rows) {
      const shop = r.shop ? toShop(r.shop) : { shopId: String(r.shop_id), name: String(r.shop_id), title: null, url: null, iconUrl: null, currency: null, soldCount: 0, reviewCount: 0, reviewAverage: null, activeCount: 0, openedAt: null };
      if (!shops.has(shop.shopId) || r.shop) shops.set(shop.shopId, shop);
    }
    for (const s of shops.values()) {
      const known = await this.prisma.listIdeaShop.findUnique({ where: { shopId: s.shopId }, select: { shopId: true } });
      // Chỉ có id (thiếu thông tin shop): tạo bản tối thiểu, không ghi đè thông tin đã có.
      if (s.name === s.shopId && known) continue;
      await this.saveShop(s);
    }
    for (const r of rows) {
      const i = toItem(r);
      const data = { shopId: i.shopId, title: i.title, description: i.description, url: i.url, price: i.price, currency: i.currency, image: i.image, images: i.images, favorites: i.favorites, tags: i.tags, hasVariations: i.hasVariations, personalizable: i.personalizable, listedAt: i.listedAt, syncedAt: new Date() };
      await this.prisma.listIdeaProduct.upsert({ where: { listingId: i.listingId }, create: { listingId: i.listingId, ...data }, update: data });
    }
  }

  /** Chi tiết một sản phẩm: lấy mới từ nguồn (ảnh, shop) và đánh giá (tổng, 30 ngày). */
  async detail(listingId: string) {
    if (!/^\d{5,15}$/.test(listingId)) throw new NotFoundException('Mã sản phẩm không hợp lệ');
    this.client.assertConfigured();
    const raw = await this.client.listing(listingId);
    await this.save([raw]);
    const item = toItem(raw);
    let reviewCount: number | null = null;
    let reviews30d: number | null = null;
    try {
      const r = await this.client.reviews(listingId);
      reviewCount = r.count;
      reviews30d = recentCount(r.results.map((x) => x.created_timestamp));
      await this.prisma.listIdeaProduct.update({ where: { listingId }, data: { reviewCount, reviews30d, detailSyncedAt: new Date() } });
    } catch {
      // Không lấy được đánh giá: vẫn hiện phần còn lại.
    }
    return {
      ...view(item),
      description: item.description,
      images: item.images,
      tags: item.tags,
      reviewCount,
      reviews30d,
      shop: raw.shop ? shopView(toShop(raw.shop)) : null,
    };
  }
}
