import { z } from 'zod';
import { cleanDescription } from '../common/html.js';

/**
 * Dữ liệu store Shopify do trình duyệt người dùng đọc (IP người dùng, như đang xem shop) rồi gửi về.
 * Không tin dữ liệu: giới hạn kích thước, chỉ nhận link https, lọc HTML mô tả trước khi lưu.
 */

const https = z
  .string()
  .max(2000)
  .refine((u) => {
    try {
      return new URL(u).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Link phải là https');

const money = z.number().min(0).max(1_000_000);
const text = (max: number) => z.string().max(max);
const domain = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?=.{3,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/, 'Tên miền store không hợp lệ');
const handle = z.string().regex(/^[a-z0-9][a-z0-9\-_.%]{0,254}$/i, 'Handle không hợp lệ');

const variantSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  title: text(255).default(''),
  option1: text(255).nullable().default(null),
  option2: text(255).nullable().default(null),
  option3: text(255).nullable().default(null),
  price: money,
  compareAt: money.nullable().default(null),
  sku: text(255).nullable().default(null),
  available: z.boolean().default(true),
  image: https.nullable().default(null),
});

export const importItemSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String).pipe(z.string().regex(/^\d{1,20}$/, 'Mã sản phẩm không hợp lệ')),
  handle,
  title: z.string().trim().min(1).max(500),
  bodyHtml: text(200_000).default(''),
  vendor: text(255).default(''),
  productType: text(255).default(''),
  tags: z.array(text(255)).max(250).default([]),
  publishedAt: z.string().datetime({ offset: true }).nullable().default(null),
  images: z.array(https).max(100).default([]),
  options: z.array(z.object({ name: text(255), values: z.array(text(255)).max(250) })).max(3).default([]),
  variants: z.array(variantSchema).min(1).max(2048),
});

export const importSchema = z.object({
  kind: z.enum(['shop', 'collection', 'listing']),
  domain,
  collection: handle.optional(),
  collectionTitle: text(255).optional(),
  shop: z.object({
    name: z.string().trim().min(1).max(255),
    currency: z.string().regex(/^[A-Z]{3}$/).default('USD'),
    productCount: z.number().int().min(0).max(10_000_000).default(0),
  }),
  /** Tổng số sản phẩm của nguồn (store/collection) lúc cào. */
  total: z.number().int().min(0).max(10_000_000).default(0),
  items: z.array(importItemSchema).min(1, 'Không có sản phẩm nào để lưu').max(200, 'Gửi tối đa 200 sản phẩm mỗi đợt'),
  /** Gửi theo đợt: đợt đầu (false) thay danh sách cũ, các đợt sau (true) nối thêm. Tổng tối đa 500. */
  append: z.boolean().default(false),
});

export type ImportBody = z.output<typeof importSchema>;
export type ImportItem = z.output<typeof importItemSchema>;

export const shopifyShopId = (domain: string) => `shp-${domain}`;
export const shopifyProductId = (id: string) => `shp-${id}`;

export function importKey(b: Pick<ImportBody, 'kind' | 'domain' | 'collection'> & { handle?: string }): string {
  if (b.kind === 'collection') return `shopify:collection:${b.domain}/${b.collection}`;
  if (b.kind === 'listing') return `shopify:listing:${b.domain}/${b.handle}`;
  return `shopify:shop:${b.domain}`;
}

/** Sản phẩm Shopify → dòng list_idea_products. */
export function toRow(i: ImportItem, b: ImportBody) {
  const prices = i.variants.map((v) => v.price);
  const min = Math.min(...prices);
  const cheapest = i.variants.find((v) => v.price === min)!;
  const compare = cheapest.compareAt !== null && cheapest.compareAt > min ? cheapest.compareAt : null;
  return {
    listingId: shopifyProductId(i.id),
    source: 'shopify',
    shopId: shopifyShopId(b.domain),
    title: i.title,
    description: cleanDescription(i.bodyHtml) || null,
    url: `https://${b.domain}/products/${i.handle}`,
    price: min,
    priceMax: Math.max(...prices),
    compareAt: compare,
    currency: b.shop.currency,
    image: i.images[0] ?? null,
    images: i.images,
    favorites: 0,
    tags: i.tags,
    hasVariations: i.variants.length > 1,
    personalizable: false,
    listedAt: i.publishedAt ? new Date(i.publishedAt) : null,
    productType: i.productType || null,
    vendor: i.vendor || null,
    options: i.options,
    variants: i.variants,
    variantCount: i.variants.length,
  };
}
