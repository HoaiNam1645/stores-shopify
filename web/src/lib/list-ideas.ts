/** Khớp với api/src/list-ideas. */
export type ListSort = "relevance" | "newest" | "price_asc" | "price_desc";

export interface ListIdeaShop {
  shopId: string;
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

export type CrawlKind = "search" | "shop" | "listing";

export interface CrawlSummary {
  id: string;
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

export const KIND_LABEL: Record<CrawlKind, string> = { search: "Từ khoá", shop: "Shop", listing: "Sản phẩm" };

/** Ô tra cứu để cào lại đúng nguồn của một lần cào. */
export function crawlQuery(c: Pick<CrawlSummary, "kind" | "query">): string {
  return c.kind === "shop" ? `/shop/${c.query}` : c.kind === "listing" ? `/listing/${c.query}` : c.query;
}

export interface ListIdeaDetail extends ListIdeaItem {
  description: string | null;
  images: string[];
  tags: string[];
  reviewCount: number | null;
  reviews30d: number | null;
  shop: ListIdeaShop | null;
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
