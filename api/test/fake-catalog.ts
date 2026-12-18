import type { FileRef } from '../src/listings/listing-engine.js';
import { ShopifyUserError, type MediaState, type ProductInfo, type ShopProductState, type StagedFile } from '../src/listings/shopify-catalog.js';

interface FakeProduct {
  domain: string;
  id: string;
  listingId: string;
  handle: string;
  input: Record<string, unknown>;
  media: string[];
  metafields: Record<string, string>;
  collections: string[];
  published: boolean;
  reviews: { id: string; handle: string; fields: { key: string; value: string }[] }[];
  /** Trạng thái trên store (sửa trực tiếp trong test để giả lập thao tác trên Shopify admin). */
  status?: ShopProductState['status'];
  title?: string;
}

/**
 * Shopify giả cho luồng đăng, mô phỏng hành vi đã kiểm chứng trên store thật:
 * productSet upsert theo listing_id; ảnh {id} dùng lại, {originalSource} tạo media mới; handle bị chiếm thì lỗi.
 */
export class FakeCatalog {
  products = new Map<string, FakeProduct>();
  /** Handle đã có sản phẩm khác (không phải của Macor). */
  foreignHandles = new Set<string>();
  collections = new Map<string, string>([['personalized', 'gid://shopify/Collection/1']]);
  /** Collection tự động (có điều kiện): không thêm thủ công được. */
  smartCollections = new Map<string, string>([['best-sellers', 'gid://shopify/Collection/9']]);
  themeTemplates = new Set<string>(['personalized']);
  calls: string[] = [];
  /** Lần gọi tới method này sẽ ném lỗi (một lần). */
  failOnce = new Map<string, Error>();
  private seq = 0;
  private mediaSeq = 0;

  reset() {
    this.products.clear();
    this.foreignHandles.clear();
    this.calls = [];
    this.failOnce.clear();
  }

  private hit(name: string) {
    this.calls.push(name);
    const e = this.failOnce.get(name);
    if (e) {
      this.failOnce.delete(name);
      throw e;
    }
  }

  /** Sản phẩm của một lượt đăng trên một store. */
  product(domain: string, listingId: string) {
    return this.products.get(`${domain}|${listingId}`);
  }

  private byId(productId: string) {
    return [...this.products.values()].find((x) => x.id === productId)!;
  }

  count(name: string) {
    return this.calls.filter((c) => c === name).length;
  }

  async ensureDefinitions() {
    this.hit('ensureDefinitions');
  }
  async onlineStorePublication() {
    return 'gid://shopify/Publication/1';
  }
  async collectionsByHandle(_d: string, _t: string, handles: string[]) {
    return {
      found: handles
        .filter((h) => this.collections.has(h) || this.smartCollections.has(h))
        .map((h) => ({ handle: h, id: (this.collections.get(h) ?? this.smartCollections.get(h))!, title: h, smart: this.smartCollections.has(h) })),
      missing: handles.filter((h) => !this.collections.has(h) && !this.smartCollections.has(h)),
    };
  }
  async themeTemplateExists(_d: string, _t: string, suffix: string) {
    return this.themeTemplates.has(suffix);
  }
  async productByHandle(domain: string, _t: string, handle: string) {
    if (this.foreignHandles.has(handle)) return { id: 'gid://shopify/Product/foreign', listingId: null };
    const p = [...this.products.values()].find((x) => x.domain === domain && x.handle === handle);
    return p ? { id: p.id, listingId: p.listingId } : null;
  }
  async productByListing(domain: string, _t: string, listingId: string): Promise<ProductInfo | null> {
    const p = this.product(domain, listingId);
    return p ? { id: p.id, handle: p.handle, onlineStoreUrl: null } : null;
  }
  async stageImages(_d: string, _t: string, files: StagedFile[]) {
    this.hit('stageImages');
    return files.map((f) => `staged://${f.filename}/${++this.seq}`);
  }
  async productSet(domain: string, _t: string, input: Record<string, unknown>, listingId: string) {
    this.hit('productSet');
    const handle = input.handle as string;
    if (this.foreignHandles.has(handle)) throw new ShopifyUserError('Handle already in use', ['HANDLE_NOT_UNIQUE']);
    const existing = this.product(domain, listingId);
    const media = (input.files as FileRef[]).map((f) => {
      if ('id' in f) {
        if (!existing?.media.includes(f.id)) throw new ShopifyUserError(`File ${f.id} does not exist`);
        return f.id;
      }
      return `gid://shopify/MediaImage/${++this.mediaSeq}`;
    });
    const p: FakeProduct = existing ?? { domain, id: `gid://shopify/Product/${++this.seq}`, listingId, handle, input, media: [], metafields: {}, collections: [], published: false, reviews: [] };
    Object.assign(p, { input, media, handle: existing?.handle ?? handle });
    this.products.set(`${domain}|${listingId}`, p);
    return p.id;
  }
  async waitMedia(_d: string, _t: string, productId: string): Promise<MediaState[]> {
    this.hit('waitMedia');
    const p = this.byId(productId);
    return p.media.map((id) => ({ id, status: 'READY', errors: [] }));
  }
  async setMetafields(_d: string, _t: string, m: { ownerId: string; namespace: string; key: string; value: string }[]) {
    this.hit('setMetafields');
    for (const x of m) {
      const p = this.byId(x.ownerId);
      p.metafields[`${x.namespace}.${x.key}`] = x.value;
    }
  }
  async reviewDefinition() {
    this.hit('reviewDefinition');
    return { fields: new Set(['author', 'rating', 'body', 'review_date', 'verified_buyer', 'featured', 'source', 'product']) };
  }
  async upsertReview(domain: string, _t: string, handle: string, fields: { key: string; value: string }[]) {
    this.hit('upsertReview');
    const product = [...this.products.values()].find((p) => p.domain === domain && fields.some((field) => field.key === 'product' && field.value === p.id));
    if (!product) throw new Error('Fake review không tìm thấy sản phẩm');
    const existing = product.reviews.find((review) => review.handle === handle);
    if (existing) {
      existing.fields = fields;
      return existing.id;
    }
    const review = { id: `gid://shopify/Metaobject/${++this.seq}`, handle, fields };
    product.reviews.push(review);
    return review.id;
  }
  async productReviewReferences(_d: string, _t: string, productId: string) {
    return this.byId(productId).reviews.map(({ id, handle }) => ({ id, handle }));
  }
  async defaultLocation() {
    this.hit('defaultLocation');
    return { id: 'gid://shopify/Location/1', name: 'Kho chính' };
  }
  async leaveCollections(_d: string, _t: string, productId: string, ids: string[]) {
    this.hit('leaveCollections');
    const p = this.byId(productId);
    p.collections = p.collections.filter((c) => !ids.includes(c));
  }
  async joinCollections(_d: string, _t: string, productId: string, ids: string[]) {
    this.hit('joinCollections');
    if (ids.some((id) => [...this.smartCollections.values()].includes(id))) throw new ShopifyUserError('Cannot add products to smart collections');
    const p = this.byId(productId);
    p.collections = [...new Set([...p.collections, ...ids])];
  }
  async publish(_d: string, _t: string, productId: string) {
    this.hit('publish');
    this.byId(productId).published = true;
  }
  async productImages(_d: string, _t: string, productId: string) {
    const p = this.byId(productId);
    const variants = (p.input.variants as { optionValues: { name: string }[]; file?: { id?: string } }[]) ?? [];
    const url = (id: string) => `https://cdn.shopify.com/${id.split('/').pop()}.png`;
    const variantImages = new Map<string, string>();
    for (const v of variants) {
      const n = (p.input.files as unknown[]).findIndex((f) => JSON.stringify(f) === JSON.stringify(v.file));
      if (n !== -1 && p.media[n]) variantImages.set(v.optionValues.map((o) => o.name).join(' / '), url(p.media[n]!));
    }
    return { images: p.media.map((id, i) => ({ url: url(id), alt: `Ảnh ${i + 1}` })), variantImages };
  }

  /** Giả lập xoá sản phẩm trên Shopify admin. */
  deleteProduct(productId: string) {
    for (const [k, p] of this.products) if (p.id === productId) this.products.delete(k);
  }

  async productsState(_d: string, _t: string, ids: string[]) {
    this.hit('productsState');
    const out = new Map<string, ShopProductState | null>();
    for (const id of ids) {
      const p = [...this.products.values()].find((y) => y.id === id);
      out.set(id, p ? { status: p.status ?? ((p.input.status as ShopProductState['status']) || 'DRAFT'), title: p.title ?? (typeof p.input.title === 'string' ? p.input.title : ''), handle: p.handle } : null);
    }
    return out;
  }

  async productInfo(_d: string, _t: string, productId: string): Promise<ProductInfo | null> {
    const p = [...this.products.values()].find((y) => y.id === productId);
    return p ? { id: p.id, handle: p.handle, onlineStoreUrl: null } : null;
  }
}
