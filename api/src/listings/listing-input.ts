import { z } from 'zod';
import { cleanDescription } from '../common/html.js';
import { MAX_VARIANTS, optionKey, stockQuantity } from '../templates/template-config.js';

const money = z.number().min(0, 'Giá không được âm').max(1_000_000).transform((n) => Math.round(n * 100) / 100);

/** Tối đa ảnh mỗi sản phẩm (Shopify cho 250 media; giữ thấp để đăng nhanh). */
export const MAX_IMAGES = 50;

/**
 * Lựa chọn của người đăng, lưu cùng lượt đăng để mở lại và sửa.
 * Mọi thứ khác (giá gốc, SKU, mô tả, mặc định) lấy từ template.
 */
export const listingInputSchema = z.object({
  templateId: z.string().uuid('Chọn template'),
  title: z.string().trim().min(1, 'Nhập tên sản phẩm').max(255, 'Tên sản phẩm tối đa 255 ký tự'),
  status: z.enum(['DRAFT', 'ACTIVE'], { message: 'Trạng thái phải là DRAFT hoặc ACTIVE' }),
  storeIds: z.array(z.string().uuid()).max(50).default([]),
  /** Giá trị option không đăng, theo mã option. Ví dụ { color: ['Sport Grey'] }. */
  excluded: z.record(optionKey, z.array(z.string().max(255)).max(250)).default({}),
  /** Sửa riêng từng biến thể cho sản phẩm này (khoá = "Black / S"). */
  variants: z
    .array(
      z.object({
        key: z.string().min(1).max(800),
        price: money.nullable().default(null),
        compareAtPrice: money.nullable().default(null),
        disabled: z.boolean().default(false),
        /** Số lượng kho riêng; null = theo số chung của sản phẩm hoặc template. */
        quantity: stockQuantity.nullable().default(null),
      }),
    )
    .max(MAX_VARIANTS)
    .default([]),
  /** Kho riêng cho sản phẩm này; null = theo template. quantity null = số lượng trong template. */
  inventory: z
    .object({ track: z.boolean(), oversell: z.boolean().default(false), quantity: stockQuantity.nullable().default(null) })
    .nullable()
    .default(null),
  /** Collection (handle) của sản phẩm này; null = theo template. */
  collections: z.array(z.string().trim().min(1).max(255)).max(50).nullable().default(null),
  /** Chỉ dùng khi sửa: ghi lại toàn bộ số lượng kho lên store, kể cả ô không đổi. Không lưu. */
  restock: z.boolean().default(false),
  /** Thứ tự = thứ tự ảnh trên Shopify; ảnh đầu là ảnh chính. Gán ảnh cho một giá trị option (thường là màu). */
  images: z
    .array(
      z.object({
        uploadId: z.string().uuid(),
        alt: z.string().trim().max(512).default(''),
        optionKey: optionKey.nullable().default(null),
        optionValue: z.string().max(255).nullable().default(null),
      }),
    )
    .max(MAX_IMAGES, `Tối đa ${MAX_IMAGES} ảnh mỗi sản phẩm`)
    .default([]),
  /** Mô tả riêng của sản phẩm (ví dụ lấy từ TikTok); null = dùng mô tả của template. Làm sạch HTML ngay khi nhận. */
  descriptionHtml: z
    .string()
    .max(100_000, 'Mô tả quá dài (tối đa 100.000 ký tự)')
    .nullable()
    .default(null)
    .transform((h) => (h === null ? null : cleanDescription(h))),
  /** Sản phẩm gốc ở Ideas. Chỉ ghi lúc tạo; sửa sau không đổi được. */
  source: z
    .object({
      /** TIKTOK: Ideas TikTok (store > 0); LIST_IDEAS: sản phẩm List Ideas (store 0). */
      platform: z.enum(['TIKTOK', 'LIST_IDEAS']),
      storeId: z.number().int().min(0),
      productId: z.string().trim().min(1).max(64),
    })
    .refine((s) => (s.platform === 'LIST_IDEAS') === (s.storeId === 0), 'Nguồn sản phẩm không hợp lệ')
    .nullable()
    .default(null),
  /** Review tự động lấy từ một sản phẩm List Ideas tương đồng. */
  reviews: z
    .object({
      enabled: z.boolean().default(true),
      sourceProductId: z.string().trim().min(1).max(64),
      sourceTitle: z.string().trim().min(1).max(500),
      available: z.number().int().min(1).max(1000),
    })
    .nullable()
    .default(null),
});

export type ListingInput = z.output<typeof listingInputSchema>;
export type ListingImageInput = ListingInput['images'][number];
