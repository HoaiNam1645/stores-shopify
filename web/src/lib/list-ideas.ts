/** Khớp với api/src/list-ideas. */
export type ListSort = "relevance" | "newest" | "price_asc" | "price_desc";

export interface ListIdeaShop {
  shopId: string;
  source?: string;
  name: string;
  title: string | null;
  url: string | null;
  iconUrl: string | null;
  currency: string | null;
  soldCount: number;
  reviewCount: number;
  reviewAverage: number | null;
  activeCount: number;
  openedAt: string | null;
  ageDays: number | null;
}

export interface ListIdeaItem {
  listingId: string;
  shopId: string;
  shopName: string | null;
  title: string;
  url: string | null;
  price: number;
  currency: string;
  image: string | null;
  favorites: number;
  hasVariations: boolean;
  personalizable: boolean;
  listedAt: string | null;
  ageDays: number | null;
  /** Lượt yêu thích mỗi ngày kể từ lúc đăng. */
  favPerDay: number | null;
  /** Có khi đã cào kèm đánh giá. */
  reviewCount: number | null;
  reviews30d: number | null;
  /** market (mặc định) | shopify; các trường sau chỉ có với store Shopify. */
  source?: string;
  priceMax?: number | null;
  compareAt?: number | null;
  variantCount?: number | null;
  productType?: string | null;
}

export interface ListLookup {
  kind: "search" | "listing" | "shop";
  query: string;
  shop: ListIdeaShop | null;
  items: ListIdeaItem[];
  total: number;
  nextOffset: number | null;
  /** Lần cào trước của cùng nguồn (nếu có). */
  saved: { id: string; count: number; crawledAt: string } | null;
}

export type CrawlKind = "search" | "shop" | "collection" | "listing";

export interface CrawlSummary {
  id: string;
  source?: string;
  kind: CrawlKind;
  query: string;
  total: number;
  count: number;
  withReviews: boolean;
  crawledAt: string;
  createdBy: { id: string; name: string } | null;
  thumbs?: string[];
  shop?: ListIdeaShop | null;
}

export const KIND_LABEL: Record<CrawlKind, string> = { search: "Từ khoá", shop: "Shop", collection: "Collection", listing: "Sản phẩm" };

/** Tên sàn hiển thị (không ghi tên nguồn marketplace). */
export const SOURCE_LABEL: Record<string, string> = { market: "Marketplace", shopify: "Shopify" };

/** Link xem chi tiết trong Macor: sản phẩm Shopify đọc trực tiếp từ trình duyệt theo link gốc. */
export function detailHref(p: Pick<ListIdeaItem, "listingId" | "source" | "url">): string {
  return p.source === "shopify" && p.url ? `/list-ideas/store-product?u=${encodeURIComponent(p.url)}` : `/list-ideas/${p.listingId}`;
}

/** Ô tra cứu để cào lại đúng nguồn của một lần cào. */
export function crawlQuery(c: Pick<CrawlSummary, "kind" | "query">): string {
  return c.kind === "shop" ? `/shop/${c.query}` : c.kind === "listing" ? `/listing/${c.query}` : c.query;
}

/** Ô tra cứu + sàn để mở lại đúng nguồn của một lần cào. */
export function crawlLookupHref(c: Pick<CrawlSummary, "kind" | "query" | "source"> & { shop?: ListIdeaShop | null }): string | null {
  if (c.source === "shopify") return c.shop?.url ? `/list-ideas?tab=lookup&src=shopify&q=${encodeURIComponent(c.shop.url)}` : null;
  return `/list-ideas?q=${encodeURIComponent(crawlQuery(c))}`;
}

export interface ListIdeaDetail extends ListIdeaItem {
  description: string | null;
  images: string[];
  tags: string[];
  reviewCount: number | null;
  reviews30d: number | null;
  shop: ListIdeaShop | null;
  /** Đã cào: toàn bộ đánh giá đã lưu; chưa cào: 100 đánh giá mới nhất. */
  reviews?: ListIdeaReview[];
  /** Lúc lưu đánh giá (null = chưa cào sản phẩm này). */
  reviewsSavedAt?: string | null;
}

export interface ListIdeaReview {
  rating: number | null;
  text: string | null;
  language: string | null;
  image: string | null;
  postedAt: string | null;
}

export function money(n: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
}

/** "10 ngày", "3 tháng", "2 năm". */
export function ageText(days: number | null): string {
  if (days === null) return "—";
  if (days < 60) return `${days} ngày`;
  if (days < 730) return `${Math.round(days / 30)} tháng`;
  return `${Math.round(days / 365)} năm`;
}
