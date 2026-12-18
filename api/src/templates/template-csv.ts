import type { TemplateConfig } from './template-config.js';
import type { Analysis, RenderedContent } from './template-engine.js';

/** Cột theo product_template.csv (định dạng CSV sản phẩm mới của Shopify). */
export const SHOPIFY_CSV_COLUMNS = [
  'Title', 'URL handle', 'Description', 'Vendor', 'Product category', 'Type', 'Tags', 'Published on online store', 'Status',
  'SKU', 'Variant Barcodes', 'Option1 name', 'Option1 value', 'Option1 Linked To', 'Option2 name', 'Option2 value', 'Option2 Linked To',
  'Option3 name', 'Option3 value', 'Option3 Linked To', 'Price', 'Compare-at price', 'Cost per item', 'Charge tax', 'Tax code',
  'Unit price total measure', 'Unit price total measure unit', 'Unit price base measure', 'Unit price base measure unit',
  'Inventory tracker', 'Inventory quantity', 'Continue selling when out of stock', 'Weight value (grams)', 'Weight unit for display',
  'Requires shipping', 'Fulfillment service', 'Product image URL', 'Image position', 'Image alt text', 'Variant image URL', 'Gift card',
  'SEO title', 'SEO description', 'Color (product.metafields.shopify.color-pattern)', 'Google Shopping / Google product category',
  'Google Shopping / Gender', 'Google Shopping / Age group', 'Google Shopping / Manufacturer part number (MPN)',
  'Google Shopping / Ad group name', 'Google Shopping / Ads labels', 'Google Shopping / Condition', 'Google Shopping / Custom product',
  'Google Shopping / Custom label 0', 'Google Shopping / Custom label 1', 'Google Shopping / Custom label 2',
  'Google Shopping / Custom label 3', 'Google Shopping / Custom label 4', 'Packed product length', 'Packed product width',
  'Packed product height', 'Packed product dimension unit',
] as const;

const bool = (b: boolean) => (b ? 'TRUE' : 'FALSE');
const money = (n: number | null) => (n === null ? '' : n.toFixed(2));

function escape(v: string): string {
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export interface CsvExtras {
  /** Mặc định theo template; sản phẩm đã đăng dùng trạng thái của lượt đăng. */
  status?: 'DRAFT' | 'ACTIVE';
  /** Ảnh sản phẩm (URL công khai), theo thứ tự. Ảnh dư so với số biến thể nằm ở các dòng chỉ có handle + ảnh. */
  images?: { url: string; alt: string }[];
  /** URL ảnh riêng của biến thể (theo khoá "Black / S"). */
  variantImages?: Map<string, string>;
  /** false = không in dòng tiêu đề (ghép nhiều sản phẩm vào một file). */
  header?: boolean;
}

/** Một dòng mỗi biến thể đang bật; thông tin sản phẩm nằm ở dòng đầu như file mẫu. */
export function toShopifyCsv(config: TemplateConfig, analysis: Analysis, content: RenderedContent, title: string, extras: CsvExtras = {}): string {
  const d = config.defaults;
  const status = extras.status ?? d.status;
  const images = extras.images ?? [];
  const rows = analysis.variants
    .filter((v) => !v.disabled)
    .map((v, i) => {
      const r: Partial<Record<(typeof SHOPIFY_CSV_COLUMNS)[number], string>> = { 'URL handle': content.handle };
      if (i === 0) {
        Object.assign(r, {
          Title: title,
          Description: content.descriptionHtml,
          Vendor: d.vendor,
          'Product category': d.category?.name ?? '',
          Type: d.productType,
          Tags: d.tags.join(', '),
          'Published on online store': bool(status === 'ACTIVE'),
          Status: status === 'ACTIVE' ? 'Active' : 'Draft',
          'Gift card': 'FALSE',
          'SEO title': content.seoTitle,
          'SEO description': content.seoDescription,
        });
      }
      config.options.forEach((o, n) => {
        if (i === 0) r[`Option${n + 1} name` as 'Option1 name'] = o.name;
        r[`Option${n + 1} value` as 'Option1 value'] = v.values[n]!;
      });
      Object.assign(r, {
        SKU: v.sku,
        Price: money(v.price),
        'Compare-at price': money(v.compareAtPrice),
        'Cost per item': money(v.cost),
        'Charge tax': bool(d.taxable),
        'Inventory tracker': d.trackInventory ? 'shopify' : '',
        'Inventory quantity': v.quantity === null ? '' : String(v.quantity),
        'Continue selling when out of stock': d.trackInventory && !d.oversell ? 'DENY' : 'CONTINUE',
        'Weight value (grams)': String(v.weightGrams),
        'Weight unit for display': 'g',
        'Requires shipping': bool(d.requiresShipping),
        'Fulfillment service': 'manual',
        'Variant image URL': extras.variantImages?.get(v.key) ?? '',
      });
      if (images[i]) Object.assign(r, { 'Product image URL': images[i]!.url, 'Image position': String(i + 1), 'Image alt text': images[i]!.alt });
      return SHOPIFY_CSV_COLUMNS.map((c) => escape(r[c] ?? '')).join(',');
    });
  // Ảnh nhiều hơn số biến thể: thêm dòng chỉ có handle + ảnh (đúng định dạng CSV của Shopify).
  for (let i = rows.length; i < images.length; i++) {
    const r: Partial<Record<(typeof SHOPIFY_CSV_COLUMNS)[number], string>> = {
      'URL handle': content.handle,
      'Product image URL': images[i]!.url,
      'Image position': String(i + 1),
      'Image alt text': images[i]!.alt,
    };
    rows.push(SHOPIFY_CSV_COLUMNS.map((c) => escape(r[c] ?? '')).join(','));
  }
  const lines = extras.header === false ? rows : [SHOPIFY_CSV_COLUMNS.map(escape).join(','), ...rows];
  return lines.join('\r\n') + '\r\n';
}
