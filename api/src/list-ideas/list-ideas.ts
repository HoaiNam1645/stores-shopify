import type { RawListing, RawShop } from './list-ideas.client.js';

// ---------------------------------------------------------------------------
// Nhận diện ô tra cứu: từ khoá, link sản phẩm, link shop, link trang tìm kiếm
// ---------------------------------------------------------------------------

export type LookupInput = { kind: 'listing'; id: string } | { kind: 'shop'; name: string } | { kind: 'search'; keywords: string };

/**
 * Người dùng dán link hoặc gõ từ khoá. Nhận diện theo đường dẫn, không theo tên miền:
 * /listing/<số>/… → một sản phẩm; /shop/<tên> → một shop; trang tìm kiếm có ?q= → từ khoá; chỉ số → mã sản phẩm.
 */
export function parseLookup(raw: string): LookupInput | null {
  const q = raw.trim();
  if (!q) return null;
  if (/^\d{5,15}$/.test(q)) return { kind: 'listing', id: q };
  // Link đầy đủ, link không có https://, hoặc chỉ đường dẫn (/shop/Ten, /listing/123).
  const looksUrl = /^https?:\/\//i.test(q) || /^[\w.-]+\.[a-z]{2,}\//i.test(q) || q.startsWith('/');
  if (looksUrl) {
    let u: URL;
    try {
      u = new URL(/^https?:\/\//i.test(q) ? q : q.startsWith('/') ? `https://local.invalid${q}` : `https://${q}`);
    } catch {
      return { kind: 'search', keywords: q };
    }
    const listing = u.pathname.match(/\/listing\/(\d{5,15})(?:\/|$)/);
    if (listing) return { kind: 'listing', id: listing[1]! };
    const shop = u.pathname.match(/\/shop\/([A-Za-z0-9_-]{2,40})(?:\/|$)/);
    if (shop) return { kind: 'shop', name: shop[1]! };
    const listingParam = u.searchParams.get('listing_id');
    if (listingParam && /^\d{5,15}$/.test(listingParam)) return { kind: 'listing', id: listingParam };
    const kw = u.searchParams.get('q') ?? u.searchParams.get('search_query');
    if (kw?.trim()) return { kind: 'search', keywords: kw.trim().slice(0, 200) };
    return null;
  }
  return { kind: 'search', keywords: q.slice(0, 200) };
}

// ---------------------------------------------------------------------------
// Chuẩn hoá dữ liệu
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Nguồn trả tên/mô tả đã mã hoá HTML (&#39;, &amp;…): giải mã để hiển thị và lưu. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export interface IdeaShop {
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
  openedAt: Date | null;
}

export interface IdeaItem {
  listingId: string;
  shopId: string;
  shopName: string | null;
  title: string;
  description: string | null;
  url: string | null;
  price: number;
  currency: string;
  image: string | null;
  images: string[];
  favorites: number;
  tags: string[];
  hasVariations: boolean;
  personalizable: boolean;
  listedAt: Date | null;
}

const ts = (n: number | null | undefined) => (typeof n === 'number' && n > 0 ? new Date(n * 1000) : null);

export function toShop(s: RawShop): IdeaShop {
  return {
    shopId: String(s.shop_id),
    name: s.shop_name,
    title: s.title ? decodeEntities(s.title) : null,
    url: s.url ?? null,
    iconUrl: s.icon_url_fullxfull ?? null,
    currency: s.currency_code ?? null,
    soldCount: s.transaction_sold_count ?? 0,
    reviewCount: s.review_count ?? 0,
    reviewAverage: s.review_average ?? null,
    activeCount: s.listing_active_count ?? 0,
    openedAt: ts(s.created_timestamp),
  };
}

export function toItem(l: RawListing): IdeaItem {
  const images = [...(l.images ?? [])].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  return {
    listingId: String(l.listing_id),
    shopId: String(l.shop_id),
    shopName: l.shop?.shop_name ?? null,
    title: decodeEntities(l.title),
    description: l.description ? decodeEntities(l.description) : null,
    url: l.url ?? null,
    price: l.price.divisor ? l.price.amount / l.price.divisor : l.price.amount,
    currency: l.price.currency_code,
    image: images[0]?.url_570xN ?? images[0]?.url_fullxfull ?? null,
    images: images.map((i) => i.url_fullxfull ?? i.url_570xN).filter((x): x is string => !!x),
    favorites: l.num_favorers ?? 0,
    tags: (l.tags ?? []).map(decodeEntities),
    hasVariations: !!l.has_variations,
    personalizable: !!l.is_personalizable,
    // Ngày đăng gốc (không đổi khi gia hạn) nếu có.
    listedAt: ts(l.original_creation_timestamp ?? l.created_timestamp),
  };
}

/** Số ngày từ lúc đăng (ít nhất 1). */
export function ageDays(listedAt: Date | null, now = Date.now()): number | null {
  return listedAt ? Math.max(1, Math.floor((now - listedAt.getTime()) / 86_400_000)) : null;
}

/** "Đang lên": lượt yêu thích mỗi ngày kể từ lúc đăng (nguồn không cho số bán từng sản phẩm). */
export function favPerDay(favorites: number, listedAt: Date | null, now = Date.now()): number | null {
  const d = ageDays(listedAt, now);
  return d ? Math.round((favorites / d) * 100) / 100 : null;
}

/** Số đánh giá trong 30 ngày gần nhất. */
export function recentCount(timestamps: (number | null | undefined)[], days = 30, now = Date.now()): number {
  const since = now / 1000 - days * 86_400;
  return timestamps.filter((t) => typeof t === 'number' && t >= since).length;
}
