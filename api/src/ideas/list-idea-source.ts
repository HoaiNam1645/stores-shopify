import type { ListIdeaProduct } from '@prisma/client';
import type { FelineProductDetail } from './feline-ideas.client.js';

/**
 * Sản phẩm List Ideas (Marketplace / store Shopify đã cào) đi chung luồng đăng với Ideas TikTok:
 * khoá "store:product" dùng store 0, product = mã sản phẩm List Ideas.
 */
export const LIST_IDEAS_STORE = 0;

export type SourcePlatform = 'TIKTOK' | 'LIST_IDEAS';

export const platformOf = (storeId: number): SourcePlatform => (storeId === LIST_IDEAS_STORE ? 'LIST_IDEAS' : 'TIKTOK');

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Mô tả chữ thường (Marketplace) → HTML đoạn văn; mô tả đã là HTML (store Shopify) giữ nguyên. */
export function descriptionHtml(text: string | null): string {
  if (!text?.trim()) return '';
  if (/<(p|div|br|ul|ol|li|h[1-6]|span|strong|em|table)\b/i.test(text)) return text;
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escape(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

interface RawVariant {
  id?: string | number;
  option1?: string | null;
  option2?: string | null;
  option3?: string | null;
  price?: number | null;
  compareAt?: number | null;
  sku?: string | null;
  image?: string | null;
}

type Row = Pick<ListIdeaProduct, 'listingId' | 'title' | 'description' | 'price' | 'compareAt' | 'image' | 'images' | 'options' | 'variants' | 'vendor'>;

/**
 * Chi tiết dạng Ideas cho một sản phẩm List Ideas. usd: quy đổi giá về USD (null = không quy đổi được).
 * Store Shopify có option + biến thể đầy đủ; Marketplace chỉ có một giá (giá thấp nhất) → một biến thể không option.
 */
export function listIdeaDetail(row: Row, usd: (amount: number | null) => number | null): FelineProductDetail {
  const options = (Array.isArray(row.options) ? (row.options as { name: string; values: string[] }[]) : []).filter((o) => o?.name && Array.isArray(o.values));
  // Store Shopify chỉ có một option "Title / Default Title": coi như không có option.
  const kept = new Set(options.filter((o) => !(o.values.length === 1 && /^default title$/i.test(o.values[0] ?? ''))).map((o) => o.name));
  const raw = Array.isArray(row.variants) ? (row.variants as RawVariant[]) : [];
  const variants: FelineProductDetail['variants'] = raw.length
    ? raw.map((v, i) => ({
        sku_id: String(v.id ?? `${row.listingId}-${i + 1}`),
        sku: v.sku ?? null,
        options: Object.fromEntries(
          options.map((o, k) => [o.name, (k === 0 ? v.option1 : k === 1 ? v.option2 : v.option3) ?? ''] as const).filter(([name, x]) => !!x && kept.has(name)),
        ),
        price: usd(v.price ?? null),
        compare_at_price: usd(v.compareAt ?? null),
        inventory: null,
        image: v.image ?? null,
        sold_30d: 0,
      }))
    : [{ sku_id: row.listingId, sku: null, options: {}, price: usd(row.price), compare_at_price: usd(row.compareAt ?? null), inventory: null, image: null, sold_30d: 0 }];
  const images = [...new Set([...(Array.isArray(row.images) ? (row.images as string[]) : []), ...(row.image ? [row.image] : [])].filter((u) => typeof u === 'string' && u.startsWith('https://')))];
  return {
    product_id: row.listingId,
    store_id: LIST_IDEAS_STORE,
    platform: 'LIST_IDEAS',
    title: row.title,
    descriptionHtml: descriptionHtml(row.description),
    images,
    size_chart: null,
    category: null,
    brand: row.vendor ?? null,
    options: options.filter((o) => kept.has(o.name)),
    variants,
    package: null,
    sales: { sold_today: 0, sold_yesterday: 0, sold_7d: 0, sold_30d: 0 },
    synced_at: null,
    warnings: [],
  };
}

/** Host ảnh được phép tải về (cấu hình List Ideas + CDN Shopify). "a.com" khớp a.com và *.a.com. */
export function hostAllowed(raw: string, hosts: string[]): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return false;
    return hosts.some((h) => {
      const x = h.trim().toLowerCase().replace(/^\.+/, '');
      return !!x && (u.hostname === x || u.hostname.endsWith(`.${x}`));
    });
  } catch {
    return false;
  }
}
