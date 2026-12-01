/**
 * Đọc dữ liệu công khai của một store Shopify NGAY TRÊN TRÌNH DUYỆT người dùng (IP người dùng, như đang xem shop):
 * store chặn IP máy chủ, còn các file JSON công khai cho phép trình duyệt gọi (CORS *).
 * Gọi lần lượt, cách nhau một chút để không bị store coi là bot.
 */
import type { ListIdeaItem } from "./list-ideas";

export type StoreInput =
  | { kind: "shop"; domain: string }
  | { kind: "collection"; domain: string; collection: string }
  | { kind: "listing"; domain: string; handle: string };

/** Link store / collection / sản phẩm (có hoặc không có https://). */
export function parseStoreInput(raw: string): StoreInput | null {
  const q = raw.trim();
  if (!q) return null;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(q) ? q : `https://${q}`);
  } catch {
    return null;
  }
  const domain = u.hostname.toLowerCase();
  if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(domain)) return null;
  const product = u.pathname.match(/\/products\/([^/?#]+)/);
  if (product) return { kind: "listing", domain, handle: decodeURIComponent(product[1]!) };
  const collection = u.pathname.match(/\/collections\/([^/?#]+)/);
  if (collection && collection[1] !== "all") return { kind: "collection", domain, collection: decodeURIComponent(collection[1]!) };
  return { kind: "shop", domain };
}

export class StoreError extends Error {}

const GAP_MS = 700;
let last = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Một request JSON tới store, lần lượt; báo lỗi dễ hiểu khi store chặn hoặc không phải Shopify. */
async function getJson<T>(url: string): Promise<T> {
  const wait = last + GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
  let res: Response;
  try {
    res = await fetch(url, { credentials: "omit", headers: { Accept: "application/json" } });
  } catch {
    throw new StoreError("Không đọc được dữ liệu từ store này (store không dùng Shopify, đang tắt, hoặc chặn truy cập).");
  }
  if (res.status === 403 || res.status === 429) throw new StoreError("Store đang tạm chặn truy cập tự động từ mạng của bạn. Đợi vài phút rồi thử lại.");
  if (res.status === 404) throw new StoreError("Không tìm thấy (link sai, sản phẩm đã ẩn, hoặc store không dùng Shopify).");
  if (res.status === 401) throw new StoreError("Store đang khoá bằng mật khẩu.");
  if (!res.ok) throw new StoreError(`Store trả lỗi ${res.status}.`);
  try {
    return (await res.json()) as T;
  } catch {
    throw new StoreError("Store không trả dữ liệu sản phẩm (có thể không phải Shopify).");
  }
}

// ---------------------------------------------------------------------- dữ liệu thô

interface RawVariant {
  id: number;
  title: string;
  option1: string | null;
  option2: string | null;
  option3: string | null;
  price: string;
  compare_at_price: string | null;
  sku: string | null;
  available?: boolean;
  image_id?: number | null;
  featured_image?: { src: string } | null;
}
interface RawProduct {
  id: number;
  title: string;
  handle: string;
  body_html: string | null;
  vendor: string;
  product_type: string;
  tags: string[] | string;
  published_at: string | null;
  created_at: string;
  images: { id: number; src: string; position: number }[];
  options: { name: string; values: string[] }[];
  variants: RawVariant[];
}

export interface StoreInfo {
  domain: string;
  name: string;
  currency: string;
  productCount: number;
}

export async function storeInfo(domain: string): Promise<StoreInfo> {
  const m = await getJson<{ name?: string; currency?: string; published_products_count?: number }>(`https://${domain}/meta.json`);
  return { domain, name: m.name?.trim() || domain, currency: /^[A-Z]{3}$/.test(m.currency ?? "") ? m.currency! : "USD", productCount: m.published_products_count ?? 0 };
}

export async function collectionInfo(domain: string, handle: string): Promise<{ title: string; count: number }> {
  const c = await getJson<{ collection: { title: string; products_count?: number } }>(`https://${domain}/collections/${encodeURIComponent(handle)}.json`);
  return { title: c.collection.title, count: c.collection.products_count ?? 0 };
}

/** Một trang sản phẩm (thứ tự mặc định của store: mới đăng trước). */
export async function productsPage(input: Exclude<StoreInput, { kind: "listing" }>, page: number, limit: number): Promise<RawProduct[]> {
  const base = input.kind === "collection" ? `https://${input.domain}/collections/${encodeURIComponent(input.collection)}` : `https://${input.domain}`;
  const r = await getJson<{ products: RawProduct[] }>(`${base}/products.json?limit=${limit}&page=${page}`);
  return r.products ?? [];
}

export async function product(domain: string, handle: string): Promise<RawProduct> {
  const r = await getJson<{ product: RawProduct }>(`https://${domain}/products/${encodeURIComponent(handle)}.json`);
  return r.product;
}

// ---------------------------------------------------------------------- chuẩn hoá

const num = (s: string | null | undefined) => (s === null || s === undefined || s === "" ? null : Number(s));
const httpsOnly = (u: string) => (u.startsWith("//") ? `https:${u}` : u.replace(/^http:/, "https:"));

/** Ảnh nhỏ cho lưới (CDN Shopify nhận tham số width). */
export function thumb(src: string, width = 600): string {
  try {
    const u = new URL(httpsOnly(src));
    u.searchParams.set("width", String(width));
    return u.toString();
  } catch {
    return src;
  }
}

/** Dạng gửi về Macor để lưu (khớp api/src/list-ideas/shopify-import.ts). */
export function toImportItem(p: RawProduct) {
  const images = [...p.images].sort((a, b) => a.position - b.position).map((i) => httpsOnly(i.src));
  const byId = new Map(p.images.map((i) => [i.id, httpsOnly(i.src)]));
  return {
    id: String(p.id),
    handle: p.handle,
    title: p.title,
    bodyHtml: p.body_html ?? "",
    vendor: p.vendor ?? "",
    productType: p.product_type ?? "",
    tags: (Array.isArray(p.tags) ? p.tags : (p.tags ?? "").split(",")).map((t) => t.trim()).filter(Boolean).slice(0, 250),
    publishedAt: p.published_at ?? p.created_at ?? null,
    images: images.slice(0, 100),
    options: (p.options ?? []).slice(0, 3).map((o) => ({ name: o.name, values: o.values })),
    variants: p.variants.slice(0, 2048).map((v) => ({
      id: String(v.id),
      title: v.title,
      option1: v.option1,
      option2: v.option2,
      option3: v.option3,
      price: num(v.price) ?? 0,
      compareAt: num(v.compare_at_price),
      sku: v.sku || null,
      available: v.available ?? true,
      image: v.featured_image?.src ? httpsOnly(v.featured_image.src) : v.image_id ? (byId.get(v.image_id) ?? null) : null,
    })),
  };
}

/** Dạng hiển thị chung với List Ideas. */
export function toIdeaItem(p: RawProduct, store: StoreInfo): ListIdeaItem {
  const prices = p.variants.map((v) => num(v.price) ?? 0);
  const min = Math.min(...prices);
  const cheapest = p.variants.find((v) => (num(v.price) ?? 0) === min);
  const cmp = num(cheapest?.compare_at_price);
  const listedAt = p.published_at ?? p.created_at ?? null;
  const ageDays = listedAt ? Math.max(1, Math.floor((Date.now() - new Date(listedAt).getTime()) / 86_400_000)) : null;
  const img = [...p.images].sort((a, b) => a.position - b.position)[0];
  return {
    listingId: `shp-${p.id}`,
    shopId: `shp-${store.domain}`,
    shopName: store.name,
    title: p.title,
    url: `https://${store.domain}/products/${p.handle}`,
    price: min,
    currency: store.currency,
    image: img ? thumb(img.src) : null,
    favorites: 0,
    hasVariations: p.variants.length > 1,
    personalizable: false,
    listedAt,
    ageDays,
    favPerDay: null,
    reviewCount: null,
    reviews30d: null,
    source: "shopify",
    priceMax: Math.max(...prices),
    compareAt: cmp !== null && cmp > min ? cmp : null,
    variantCount: p.variants.length,
    productType: p.product_type || null,
  };
}

export type RawStoreProduct = RawProduct;
