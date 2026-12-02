import { FelineError, type FelineProduct, type FelineProductDetail, type FelineStore } from '../src/ideas/feline-ideas.client.js';

/** Feline giả: 2 shop, n sản phẩm, trang 100; có thể làm lỗi ở một trang. */
export class FakeFeline {
  team = 'G024';
  calls: string[] = [];
  products: FelineProduct[] = [];
  failPage: number | null = null;
  detailCalls = 0;
  /** Ghi đè chi tiết từng sản phẩm (khoá product_id). */
  details = new Map<string, Partial<FelineProductDetail>>();
  stores: FelineStore[] = [
    { store_id: 523, store_name: 'ANNA Style Crazy', shop_code: 'USLCK4EQK7', has_token: true, product_count: 0, live_count: 0, sold_30d: 785, last_synced_at: '2026-11-28 15:41:44' },
    { store_id: 882, store_name: null, shop_code: 'USUSLCWKED3V', has_token: true, product_count: 0, live_count: 0, sold_30d: 862, last_synced_at: '2026-11-28 15:34:13' },
  ];

  reset(n = 0) {
    this.calls = [];
    this.failPage = null;
    this.detailCalls = 0;
    this.details.clear();
    this.products = Array.from({ length: n }, (_, i) => this.make(i));
  }

  make(i: number, over: Partial<FelineProduct> = {}): FelineProduct {
    const store = this.stores[i % 2]!;
    return {
      store_id: store.store_id,
      store_name: store.store_name,
      shop_code: store.shop_code,
      product_id: String(1732000000000000000n + BigInt(i)),
      title: `Embroidered Sweatshirt ${i}`,
      status: 'ACTIVATE',
      image: `https://cdn.example/${i}.jpg`,
      price_min: 20 + (i % 5),
      price_max: 30 + (i % 5),
      currency: 'USD',
      sku_count: 12,
      sold_today: i % 4,
      sold_yesterday: i % 3,
      sold_7d: i % 7,
      sold_30d: i,
      orders_30d: i,
      per_day: i / 30,
      synced_at: '2026-11-28T10:00:00+07:00',
      ...over,
    };
  }

  assertConfigured() {}

  async storesList() {
    return this.stores;
  }

  async productsPage(page: number, perPage = 100) {
    this.calls.push(`products:${page}`);
    if (this.failPage === page) throw new FelineError('Feline lỗi 500: productSalesKey(): Argument #2 ($productId) must be of type string, null given', 500);
    const last = Math.max(1, Math.ceil(this.products.length / perPage));
    return { data: this.products.slice((page - 1) * perPage, page * perPage), meta: { total: this.products.length, page, per_page: perPage, last_page: last } };
  }

  async productDetail(storeId: number, productId: string, refresh = false): Promise<FelineProductDetail> {
    this.detailCalls++;
    this.calls.push(`detail:${storeId}/${productId}${refresh ? ':refresh' : ''}`);
    const p = this.products.find((x) => x.store_id === storeId && x.product_id === productId);
    if (!p) throw new FelineError('Feline không tìm thấy dữ liệu (404)', 404);
    return {
      product_id: productId,
      store_id: storeId,
      platform: 'tiktok',
      title: refresh ? `${p.title} (mới)` : p.title,
      descriptionHtml: '<h2 style="color:red" onclick="x()">Áo thêu</h2><script>alert(1)</script><p>Cotton <a href="javascript:x">link</a></p>',
      images: ['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg'],
      size_chart: null,
      category: { id: '901648', name: "Women's Pullover Sweatshirts" },
      brand: 'No brand',
      options: [{ name: 'Color', values: ['White', 'Black'] }, { name: 'Size', values: ['S', 'M'] }],
      variants: ['White', 'Black'].flatMap((c) => ['S', 'M'].map((s) => ({ sku_id: `${c}-${s}`, sku: 'C290', options: { Color: c, Size: s }, price: 70.8, compare_at_price: null, inventory: 10, image: null, sold_30d: 1 }))),
      package: { weight_grams: 340, length: 5.08, width: 38.1, height: 25.4, unit: 'CENTIMETER' },
      sales: { sold_7d: p.sold_7d, sold_30d: p.sold_30d },
      synced_at: p.synced_at,
      warnings: [],
      ...this.details.get(productId),
    };
  }
}

/** Bọc FakeFeline theo đúng giao diện FelineIdeasClient. */
export function felineClientFrom(f: FakeFeline) {
  return {
    get team() {
      return f.team;
    },
    assertConfigured: () => f.assertConfigured(),
    stores: () => f.storesList(),
    products: (page: number, perPage?: number) => f.productsPage(page, perPage),
    product: (s: number, p: string, r?: boolean) => f.productDetail(s, p, r),
  };
}
