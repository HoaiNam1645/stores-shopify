import { NotFoundException } from '@nestjs/common';
import type { Page, RawListing, RawReview, RawShop, SearchSort } from '../src/list-ideas/list-ideas.client.js';

/** Nguồn List Ideas giả: dữ liệu theo đúng dạng API thật (tìm không kèm ảnh, lô kèm ảnh và shop). */
export class FakeListIdeas {
  shops = new Map<number, RawShop>();
  items = new Map<number, RawListing>();
  reviewsOf = new Map<number, RawReview[]>();
  calls: string[] = [];

  reset() {
    this.shops.clear();
    this.items.clear();
    this.reviewsOf.clear();
    this.calls = [];
    const now = Math.floor(Date.now() / 1000);
    this.shops.set(10, { shop_id: 10, shop_name: 'CalShop', title: 'Funny &amp; Hot Calendars', transaction_sold_count: 2063, review_count: 129, review_average: 4.9, listing_active_count: 3, currency_code: 'USD', created_timestamp: now - 400 * 86_400 });
    this.shops.set(20, { shop_id: 20, shop_name: 'MugHouse', transaction_sold_count: 50, review_count: 5, listing_active_count: 1 });
    this.shops.set(30, { shop_id: 30, shop_name: 'ApparelHouse', transaction_sold_count: 300, review_count: 80, listing_active_count: 1 });
    const mk = (id: number, shop: number, title: string, cents: number, fav: number, ageDays: number): RawListing => ({
      listing_id: id,
      shop_id: shop,
      title,
      description: `About ${title} &amp; more`,
      url: `https://market.test/listing/${id}/x`,
      price: { amount: cents, divisor: 100, currency_code: 'USD' },
      num_favorers: fav,
      tags: ['calendar', 'gift'],
      has_variations: true,
      created_timestamp: now - ageDays * 86_400,
      state: 'active',
    });
    this.items.set(1000001, mk(1000001, 10, 'Hot Democrats Calendar 2027', 2499, 30, 10));
    this.items.set(1000002, mk(1000002, 10, 'Funny Cat Calendar 2027', 1999, 300, 300));
    this.items.set(1000003, mk(1000003, 10, 'Dog Mom&#39;s Calendar', 2299, 5, 1));
    this.items.set(2000001, mk(2000001, 20, 'Funny Coffee Mug', 1500, 80, 40));
    this.items.set(3000001, mk(3000001, 30, 'Mama Hoodie Personalized Gift', 3999, 120, 20));
    this.reviewsOf.set(1000001, [{ created_timestamp: now - 2 * 86_400 }, { created_timestamp: now - 45 * 86_400 }]);
    this.reviewsOf.set(3000001, Array.from({ length: 12 }, (_, i) => ({ created_timestamp: now - i * 86_400, rating: 4 + (i % 2), review: `Soft hoodie review ${i}`, language: 'en' })));
  }

  private full(l: RawListing): RawListing {
    return { ...l, images: [{ listing_image_id: l.listing_id * 10, rank: 1, url_570xN: `https://cdn.img.test/${l.listing_id}-570.jpg`, url_fullxfull: `https://cdn.img.test/${l.listing_id}.jpg` }], shop: this.shops.get(l.shop_id) };
  }

  private page(rows: RawListing[], limit: number, offset: number, sort: SearchSort): Page<RawListing> {
    const sorted = [...rows].sort((a, b) =>
      sort === 'newest' ? (b.created_timestamp ?? 0) - (a.created_timestamp ?? 0) : sort === 'price_asc' ? a.price.amount - b.price.amount : sort === 'price_desc' ? b.price.amount - a.price.amount : a.listing_id - b.listing_id,
    );
    // Như API thật: kết quả tìm không kèm ảnh, shop
    return { count: rows.length, results: sorted.slice(offset, offset + limit).map(({ images: _i, shop: _s, ...l }) => l) };
  }

  assertConfigured() {}
  imageHosts() {
    return ['.img.test'];
  }

  async search(keywords: string, o: { limit: number; offset: number; sort: SearchSort }) {
    this.calls.push(`search:${keywords}`);
    const words = keywords.toLowerCase().split(/\s+/);
    return this.page([...this.items.values()].filter((l) => words.every((w) => l.title.toLowerCase().includes(w))), o.limit, o.offset, o.sort);
  }

  async listings(ids: string[]) {
    this.calls.push(`batch:${ids.length}`);
    const rows = ids.map((id) => this.items.get(Number(id))).filter((x): x is RawListing => !!x);
    return { count: rows.length, results: rows.map((l) => this.full(l)) };
  }

  async listing(id: string) {
    this.calls.push(`listing:${id}`);
    const l = this.items.get(Number(id));
    if (!l) throw new NotFoundException('Không tìm thấy trên nguồn List Ideas (có thể đã ngừng bán)');
    return this.full(l);
  }

  async findShops(name: string) {
    this.calls.push(`shops:${name}`);
    const results = [...this.shops.values()].filter((s) => s.shop_name.toLowerCase().includes(name.toLowerCase()));
    return { count: results.length, results };
  }

  async shop(id: string) {
    return this.shops.get(Number(id))!;
  }

  async shopListings(shopId: string, o: { limit: number; offset: number; sort: SearchSort }) {
    this.calls.push(`shopListings:${shopId}`);
    return this.page([...this.items.values()].filter((l) => l.shop_id === Number(shopId)), o.limit, o.offset, o.sort);
  }

  async reviews(listingId: string, limit = 100, offset = 0) {
    this.calls.push(`reviews:${listingId}:${offset}`);
    const r = this.reviewsOf.get(Number(listingId)) ?? [];
    return { count: r.length, results: r.slice(offset, offset + limit) };
  }
}
