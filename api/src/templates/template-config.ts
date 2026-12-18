import { z } from 'zod';

/**
 * Cấu hình template, lưu dạng JSON. Thiết kế để linh hoạt:
 * - 1–3 option tự đặt tên (Shopify cho tối đa 3).
 * - Giá theo 3 lớp: nhóm biến thể (nhóm sau ghi đè nhóm trước) → phụ phí cộng dồn → sửa riêng từng biến thể.
 * - Mọi văn bản (mô tả, SEO, handle, SKU) là mẫu có biến {{...}}.
 */

export const MAX_OPTIONS = 3;
export const MAX_VARIANTS = 2048;

const money = z.number().min(0, 'Giá không được âm').max(1_000_000).transform((n) => Math.round(n * 100) / 100);
const moneyDelta = z.number().min(-1_000_000).max(1_000_000).transform((n) => Math.round(n * 100) / 100);
const grams = z.number().int('Cân nặng tính bằng gam, số nguyên').min(0).max(1_000_000);
const text = (max: number) => z.string().trim().max(max);

/** Tên biến hệ thống; mã option không được trùng để {{...}} không bị nhập nhằng. */
export const RESERVED_KEYS = ['title', 'template_name', 'store_name', 'price_min', 'price_max', 'template', 'product', 'prefix'];

export const optionKey = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,29}$/, 'Mã option chỉ gồm chữ thường, số, dấu _, bắt đầu bằng chữ');

const ownOptionKey = optionKey.refine((k) => !RESERVED_KEYS.includes(k), {
  message: `Mã option không được trùng biến hệ thống (${RESERVED_KEYS.join(', ')})`,
});

const optionValueSchema = z.object({
  value: z.string().trim().min(1, 'Giá trị không được trống').max(255),
  /** Mã ngắn dùng trong SKU, ví dụ BLK cho Black. Trống = tự sinh từ giá trị. */
  code: z
    .string()
    .trim()
    .max(20)
    .regex(/^[A-Za-z0-9-]*$/, 'Mã SKU chỉ gồm chữ, số và dấu -')
    .default(''),
  /** Màu mẫu cho option kiểu màu. */
  swatch: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Màu mẫu dạng #RRGGBB')
    .nullable()
    .default(null),
});

const optionSchema = z.object({
  key: ownOptionKey,
  name: z.string().trim().min(1, 'Nhập tên option').max(255),
  values: z.array(optionValueSchema).min(1, 'Option cần ít nhất một giá trị').max(250),
});

/** Chọn tập con giá trị cho từng option. Option không có trong match hoặc danh sách rỗng = mọi giá trị. */
const matchSchema = z.record(optionKey, z.array(z.string()).max(250)).default({});

const groupSchema = z.object({
  id: z.string().min(1).max(40),
  name: text(100).default(''),
  enabled: z.boolean().default(true),
  match: matchSchema,
  price: money,
  compareAtPrice: money.nullable().default(null),
  cost: money.nullable().default(null),
  weightGrams: grams.default(0),
  /** Dùng trong SKU qua biến {{prefix}}. */
  skuPrefix: z
    .string()
    .trim()
    .max(30)
    .regex(/^[A-Za-z0-9-]*$/, 'Tiền tố SKU chỉ gồm chữ, số và dấu -')
    .default(''),
});

const surchargeSchema = z.object({
  id: z.string().min(1).max(40),
  name: text(100).default(''),
  enabled: z.boolean().default(true),
  match: matchSchema,
  price: moneyDelta.default(0),
  compareAtPrice: moneyDelta.default(0),
  weightGrams: z.number().int().min(-1_000_000).max(1_000_000).default(0),
});

export const MAX_STOCK = 1_000_000;
export const stockQuantity = z.number().int('Số lượng kho phải là số nguyên').min(0, 'Số lượng kho không được âm').max(MAX_STOCK, 'Số lượng kho quá lớn (tối đa 1.000.000)');

const overrideSchema = z.object({
  /** Khoá biến thể: các giá trị option nối bằng " / " theo thứ tự option. */
  key: z.string().min(1).max(800),
  disabled: z.boolean().default(false),
  price: money.nullable().default(null),
  compareAtPrice: money.nullable().default(null),
  weightGrams: grams.nullable().default(null),
  sku: text(255).nullable().default(null),
  /** Số lượng kho riêng; null = theo defaults.stockQuantity. Chỉ dùng khi bật theo dõi kho. */
  quantity: stockQuantity.nullable().default(null),
});

const fieldTypes = ['text', 'textarea', 'number', 'date', 'select', 'radio', 'checkbox', 'image'] as const;

const fieldSchema = z.object({
  id: z.string().min(1).max(40),
  /** Tên line item property khách thấy trong giỏ hàng. */
  label: z.string().trim().min(1, 'Nhập nhãn trường').max(100),
  type: z.enum(fieldTypes),
  required: z.boolean().default(false),
  placeholder: text(200).default(''),
  helpText: text(300).default(''),
  maxLength: z.number().int().min(1).max(5000).nullable().default(null),
  min: z.number().nullable().default(null),
  max: z.number().nullable().default(null),
  choices: z.array(z.string().trim().min(1).max(100)).max(100).default([]),
  minFiles: z.number().int().min(0).max(20).default(1),
  maxFiles: z.number().int().min(1).max(20).default(1),
  maxFileMb: z.number().min(1).max(50).default(10),
  accept: z.array(z.string().trim().max(20)).max(10).default(['jpg', 'png']),
  /** Chỉ hiện khi biến thể đang chọn có option `optionKey` thuộc `values`. */
  showWhen: z
    .object({ optionKey, values: z.array(z.string()).min(1).max(250) })
    .nullable()
    .default(null),
});

export const templateConfigSchema = z.object({
  options: z.array(optionSchema).min(1, 'Cần ít nhất một option').max(MAX_OPTIONS, `Shopify cho tối đa ${MAX_OPTIONS} option`),
  groups: z.array(groupSchema).min(1, 'Cần ít nhất một nhóm biến thể').max(200),
  surcharges: z.array(surchargeSchema).max(100).default([]),
  overrides: z.array(overrideSchema).max(MAX_VARIANTS).default([]),
  sku: z
    .object({
      pattern: text(200).default('{{template}}-{{product}}'),
      uppercase: z.boolean().default(true),
    })
    .default({ pattern: '{{template}}-{{product}}', uppercase: true }),
  content: z
    .object({
      descriptionHtml: text(50_000).default(''),
      seoTitle: text(255).default('{{title}}'),
      seoDescription: text(500).default(''),
      handle: text(255).default('{{title}}'),
    })
    .default({ descriptionHtml: '', seoTitle: '{{title}}', seoDescription: '', handle: '{{title}}' }),
  defaults: z
    .object({
      productType: text(255).default(''),
      vendor: text(255).default(''),
      tags: z.array(z.string().trim().min(1).max(255)).max(250).default([]),
      collections: z.array(z.string().trim().min(1).max(255)).max(50).default([]),
      themeTemplate: text(100).default(''),
      category: z.object({ id: z.string().max(200), name: z.string().max(500) }).nullable().default(null),
      status: z.enum(['DRAFT', 'ACTIVE']).default('DRAFT'),
      trackInventory: z.boolean().default(false),
      /** Số lượng ghi cho mỗi biến thể khi đăng (khi bật theo dõi kho). */
      stockQuantity: stockQuantity.default(0),
      /** Vẫn bán khi hết hàng (chỉ có nghĩa khi bật theo dõi kho). */
      oversell: z.boolean().default(false),
      requiresShipping: z.boolean().default(true),
      taxable: z.boolean().default(true),
    })
    .default({
      productType: '',
      vendor: '',
      tags: [],
      collections: [],
      themeTemplate: '',
      category: null,
      status: 'DRAFT',
      trackInventory: false,
      stockQuantity: 0,
      oversell: false,
      requiresShipping: true,
      taxable: true,
    }),
  personalization: z
    .object({
      enabled: z.boolean().default(false),
      title: text(100).default('Cá nhân hoá'),
      fields: z.array(fieldSchema).max(30).default([]),
    })
    .default({ enabled: false, title: 'Cá nhân hoá', fields: [] }),
});

export type TemplateConfig = z.output<typeof templateConfigSchema>;
export type TemplateConfigInput = z.input<typeof templateConfigSchema>;
export type TemplateOption = TemplateConfig['options'][number];
export type VariantGroup = TemplateConfig['groups'][number];
export type Surcharge = TemplateConfig['surcharges'][number];
export type PersonalizationField = TemplateConfig['personalization']['fields'][number];

export const templateMetaSchema = z.object({
  name: z.string().trim().min(1, 'Nhập tên template').max(120),
  /** Mã ngắn, dùng trong SKU qua {{template}}. */
  code: z
    .string()
    .trim()
    .min(1, 'Nhập mã template')
    .max(20)
    .regex(/^[A-Za-z0-9-]+$/, 'Mã template chỉ gồm chữ, số và dấu -'),
  kind: z.string().trim().max(60).default(''),
  notes: z.string().trim().max(2000).default(''),
});

export const createTemplateSchema = templateMetaSchema.extend({
  config: templateConfigSchema,
});

export const updateTemplateSchema = createTemplateSchema.extend({
  /** Phiên bản đã đọc; khác phiên bản hiện tại = người khác vừa sửa. */
  version: z.number().int().min(1),
});

export const previewSchema = z.object({
  name: z.string().max(120).default(''),
  code: z.string().max(20).default(''),
  sampleTitle: z.string().max(255).default(''),
  config: templateConfigSchema,
});
