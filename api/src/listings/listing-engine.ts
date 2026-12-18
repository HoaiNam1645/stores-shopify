import { htmlToText, type KeywordHit, type TextField } from '../keywords/keyword-matcher.js';
import { MAX_VARIANTS, type TemplateConfig } from '../templates/template-config.js';
import { analyze, renderContent, slugify, type Analysis, type ComputedVariant, type RenderedContent } from '../templates/template-engine.js';
import type { ListingImageInput, ListingInput } from './listing-input.js';

/**
 * Bộ máy đăng sản phẩm: thuần hàm, không gọi mạng.
 * - applyListing: áp lựa chọn của người đăng lên cấu hình template.
 * - buildProductSetInput: dựng input cho productSet của Shopify.
 * - localChecks: bộ kiểm tra trước khi đăng (không cần gọi Shopify).
 */

export interface AppliedListing {
  config: TemplateConfig;
  analysis: Analysis;
  /** Biến thể sẽ đăng (đang bật, không bị bỏ chọn). */
  active: ComputedVariant[];
  /** Vấn đề trong lựa chọn của người đăng (giá trị không tồn tại…), báo như lỗi. */
  problems: string[];
}

type OwnVariant = Omit<ListingInput['variants'][number], 'quantity'> & { quantity?: number | null };
export type ListingChoices = Pick<ListingInput, 'excluded'> & Partial<Pick<ListingInput, 'inventory' | 'collections'>> & { variants: OwnVariant[] };

/** Kho và collection chọn riêng cho sản phẩm thay phần mặc định của template. */
function withListingDefaults(template: TemplateConfig, input: ListingChoices): TemplateConfig {
  const { inventory, collections } = input;
  if (!inventory && !collections) return template;
  const defaults = { ...template.defaults };
  if (collections) defaults.collections = [...new Set(collections)];
  let overrides = template.overrides;
  if (inventory) {
    defaults.trackInventory = inventory.track;
    defaults.oversell = inventory.oversell;
    if (inventory.quantity !== null) {
      // Đặt một số chung cho sản phẩm thì áp cho mọi biến thể, kể cả ô template đã đặt riêng.
      defaults.stockQuantity = inventory.quantity;
      overrides = overrides.map((o) => ({ ...o, quantity: null }));
    }
  }
  return { ...template, defaults, overrides };
}

const blankOverride = (key: string): TemplateConfig['overrides'][number] => ({ key, disabled: false, price: null, compareAtPrice: null, weightGrams: null, sku: null, quantity: null });

/** Lớp 4 (sau 3 lớp của template): bỏ giá trị option, tắt hoặc sửa giá riêng từng biến thể. */
export function applyListing(source: TemplateConfig, input: ListingChoices, ctx: { templateCode: string; productCode: string }): AppliedListing {
  const problems: string[] = [];
  const template = withListingDefaults(source, input);
  const base = analyze(template, ctx);
  const known = new Set(base.variants.map((v) => v.key));

  const excludedIdx: { index: number; values: Set<string> }[] = [];
  for (const [key, values] of Object.entries(input.excluded)) {
    const index = template.options.findIndex((o) => o.key === key);
    if (index === -1) {
      problems.push(`Template không có option mã "${key}"`);
      continue;
    }
    const option = template.options[index]!;
    for (const v of values) if (!option.values.some((x) => x.value === v)) problems.push(`${option.name}: không có giá trị "${v}"`);
    if (values.length) excludedIdx.push({ index, values: new Set(values) });
  }

  const overrides = new Map(template.overrides.map((o) => [o.key, { ...o }]));
  for (const v of input.variants) {
    if (!known.has(v.key)) {
      problems.push(`Biến thể "${v.key}" không có trong template`);
      continue;
    }
    const cur = overrides.get(v.key) ?? blankOverride(v.key);
    overrides.set(v.key, {
      ...cur,
      disabled: cur.disabled || v.disabled,
      price: v.price ?? cur.price,
      compareAtPrice: v.compareAtPrice ?? cur.compareAtPrice,
      quantity: v.quantity ?? cur.quantity,
    });
  }
  for (const v of base.variants) {
    if (!excludedIdx.some((e) => e.values.has(v.values[e.index]!))) continue;
    const cur = overrides.get(v.key) ?? blankOverride(v.key);
    overrides.set(v.key, { ...cur, disabled: true });
  }

  const config: TemplateConfig = { ...template, overrides: [...overrides.values()] };
  const analysis = analyze(config, ctx);
  // Giá gạch ngang riêng = 0 nghĩa là "không có giá gạch ngang" cho biến thể đó.
  const noCompare = new Set(input.variants.filter((v) => v.compareAtPrice === 0).map((v) => v.key));
  for (const v of analysis.variants) if (noCompare.has(v.key)) v.compareAtPrice = null;
  return { config, analysis, active: analysis.variants.filter((v) => !v.disabled), problems };
}

/** Giá trị option thực sự đăng, theo thứ tự trong template. */
export function usedOptions(config: TemplateConfig, active: ComputedVariant[]) {
  return config.options
    .map((o, i) => {
      const used = new Set(active.map((v) => v.values[i]));
      return { key: o.key, name: o.name, values: o.values.map((v) => v.value).filter((v) => used.has(v)) };
    })
    .filter((o) => o.values.length > 0);
}

/** Ảnh gán cho biến thể: ảnh đầu tiên gán đúng giá trị option của biến thể. */
export function imageForVariant(config: TemplateConfig, images: ListingImageInput[], variant: ComputedVariant): ListingImageInput | null {
  for (const img of images) {
    if (!img.optionKey || img.optionValue === null) continue;
    const i = config.options.findIndex((o) => o.key === img.optionKey);
    if (i !== -1 && variant.values[i] === img.optionValue) return img;
  }
  return null;
}

/** Ảnh trên Shopify: đã có thì dùng lại theo id, chưa có thì dùng URL staged upload. */
export type FileRef = { id: string } | { originalSource: string };

export interface ProductSetBuild {
  config: TemplateConfig;
  active: ComputedVariant[];
  content: RenderedContent;
  title: string;
  handle: string;
  status: 'DRAFT' | 'ACTIVE';
  images: ListingImageInput[];
  files: Map<string, FileRef>;
  /** Kho cần ghi: kho hàng và các biến thể (theo khoá) có số lượng phải ghi. Không có = không đụng số lượng trên store. */
  stock?: { locationId: string; keys: Set<string> } | null;
}

/**
 * Biến thể cần ghi số lượng kho: mới, hoặc số muốn đặt khác lần ghi trước.
 * Ô không đổi thì không gửi, để số đã giảm do bán hàng (hoặc sửa trên Shopify) được giữ nguyên.
 */
export function stockToWrite(active: ComputedVariant[], written: Record<string, number>): Set<string> {
  return new Set(active.filter((v) => v.quantity !== null && written[v.key] !== v.quantity).map((v) => v.key));
}

/** Số lượng đang muốn đặt của mọi biến thể được đăng, lưu lại sau khi ghi thành công. */
export function stockMap(active: ComputedVariant[]): Record<string, number> {
  return Object.fromEntries(active.filter((v) => v.quantity !== null).map((v) => [v.key, v.quantity!]));
}

const money = (n: number) => n.toFixed(2);

function fileInput(ref: FileRef, alt: string) {
  return 'id' in ref ? { id: ref.id } : { originalSource: ref.originalSource, contentType: 'IMAGE', alt };
}

/**
 * Input cho productSet. Cố ý KHÔNG gửi:
 * - metafields: Shopify tự ghi macor.listing_id từ customId; metafield khác ghi riêng bằng metafieldsSet
 *   (gửi kèm sẽ bị METAFIELD_MISMATCH, và danh sách metafield trong productSet thay thế toàn bộ).
 * - collections: danh sách thay thế toàn bộ → gỡ sản phẩm khỏi collection người bán tự thêm.
 *   Collection gắn riêng bằng productUpdate.collectionsToJoin.
 */
export function buildProductSetInput(b: ProductSetBuild) {
  const d = b.config.defaults;
  const files = b.images.map((img) => fileInput(b.files.get(img.uploadId)!, img.alt || b.title));
  const options = usedOptions(b.config, b.active);
  return {
    title: b.title,
    handle: b.handle,
    status: b.status,
    descriptionHtml: b.content.descriptionHtml,
    seo: { title: b.content.seoTitle || b.title, description: b.content.seoDescription },
    productType: d.productType,
    vendor: d.vendor,
    tags: d.tags,
    templateSuffix: d.themeTemplate || null,
    ...(d.category ? { category: d.category.id } : {}),
    files,
    productOptions: options.map((o, i) => ({ name: o.name, position: i + 1, values: o.values.map((name) => ({ name })) })),
    variants: b.active.map((v, position) => {
      const img = imageForVariant(b.config, b.images, v);
      const optionValues = b.config.options
        .map((o, i) => ({ optionName: o.name, name: v.values[i]! }))
        .filter((ov) => options.some((o) => o.name === ov.optionName));
      return {
        position: position + 1,
        optionValues,
        price: money(v.price),
        compareAtPrice: v.compareAtPrice === null ? null : money(v.compareAtPrice),
        taxable: d.taxable,
        inventoryPolicy: d.trackInventory && !d.oversell ? 'DENY' : 'CONTINUE',
        inventoryItem: {
          sku: v.sku || null,
          tracked: d.trackInventory,
          requiresShipping: d.requiresShipping,
          ...(v.cost !== null ? { cost: money(v.cost) } : {}),
          measurement: { weight: { value: v.weightGrams, unit: 'GRAMS' } },
        },
        ...(b.stock?.keys.has(v.key) && v.quantity !== null ? { inventoryQuantities: [{ locationId: b.stock.locationId, name: 'available', quantity: v.quantity }] } : {}),
        ...(img ? { file: fileInput(b.files.get(img.uploadId)!, img.alt || b.title) } : {}),
      };
    }),
  };
}

/** Mã {{product}}: số thứ tự 4 chữ số. */
export function productCodeFor(seq: number): string {
  return String(seq).padStart(4, '0');
}

export function renderListingContent(
  config: TemplateConfig,
  analysis: Analysis,
  ctx: { title: string; templateName: string; templateCode: string; storeName?: string; descriptionHtml?: string | null },
): RenderedContent {
  const content = renderContent(config, analysis, ctx);
  // Mô tả riêng (đã làm sạch) thay mô tả template; vẫn chạy qua kiểm tra từ khoá như mô tả thường.
  const descriptionHtml = ctx.descriptionHtml ?? content.descriptionHtml;
  return { ...content, descriptionHtml, handle: content.handle || slugify(ctx.title) };
}

// ---------------------------------------------------------------------------
// Kiểm tra trước khi đăng
// ---------------------------------------------------------------------------

export type CheckLevel = 'error' | 'warning' | 'ok';

export interface Check {
  id: string;
  level: CheckLevel;
  message: string;
  /** Phần của form cần sửa: title, images, variants, stores, keywords, template. */
  area: string;
}

export interface StoreForCheck {
  id: string;
  name: string;
  status: 'CONNECTED' | 'TOKEN_ERROR' | 'UNINSTALLED';
  currency: string | null;
  missingScopes: string[];
  /** Quyền app đã được cấp; bỏ trống thì không kiểm tra quyền ghi kho. */
  grantedScopes?: string[];
}

/** Scope cần thêm khi ghi số lượng kho. */
export const STOCK_SCOPES = ['write_inventory', 'read_locations'];

/** Scope bắt buộc để đăng (read_orders/read_reports chỉ cần cho thống kê). */
export const PUBLISH_SCOPES = ['write_products', 'write_publications', 'write_files'];

export interface LocalCheckInput {
  title: string;
  templateKind: string;
  otherKinds: string[];
  applied: AppliedListing;
  images: ListingImageInput[];
  keywordHits: KeywordHit[];
  stores: StoreForCheck[];
  extraPublishScopes?: string[];
}

const sample = (items: string[], n = 3) => items.slice(0, n).join(', ') + (items.length > n ? ` và ${items.length - n} biến thể khác` : '');

export function localChecks(c: LocalCheckInput): Check[] {
  const out: Check[] = [];
  const { analysis, active, config } = c.applied;
  const push = (id: string, level: CheckLevel, message: string, area: string) => out.push({ id, level, message, area });

  // Template và lựa chọn
  {
    for (const p of c.applied.problems) push('input', 'error', p, 'variants');
    // Lỗi về số biến thể đã có kiểm tra riêng bên dưới.
    for (const e of analysis.errors.filter((x) => x.area !== 'variants')) push('template', 'error', `Template: ${e.message}`, 'template');
  }

  // Tên khớp loại
  const title = c.title.trim();
  if (!title) push('title', 'error', 'Chưa nhập tên sản phẩm', 'title');
  else {
    const fold = (s: string) => slugify(s).replace(/-/g, ' ');
    const t = ` ${fold(title)} `;
    const kind = fold(c.templateKind);
    const other = c.otherKinds.map((k) => ({ k, f: fold(k) })).find(({ f }) => f && f !== kind && t.includes(` ${f} `));
    // Template chưa đặt loại thì không đủ căn cứ để so.
    if (kind && other && !t.includes(` ${kind} `)) push('title-kind', 'warning', `Tên có chữ “${other.k}” nhưng template là loại “${c.templateKind || 'chưa đặt'}”`, 'title');
    else push('title-kind', 'ok', c.templateKind ? `Tên khớp loại sản phẩm (${c.templateKind})` : 'Có tên sản phẩm', 'title');
  }

  // Biến thể
  if (active.length === 0) push('variants-count', 'error', 'Không có biến thể nào để đăng', 'variants');
  else if (active.length > MAX_VARIANTS) push('variants-count', 'error', `${active.length} biến thể, vượt giới hạn ${MAX_VARIANTS} của Shopify`, 'variants');
  else push('variants-count', 'ok', `${active.length} biến thể, dưới giới hạn ${MAX_VARIANTS.toLocaleString('vi-VN')}`, 'variants');

  const badCompare = active.filter((v) => v.compareAtPrice !== null && v.compareAtPrice <= v.price);
  if (badCompare.length) {
    push('compare-at', 'error', `Giá gạch ngang không lớn hơn giá bán: ${sample(badCompare.map((v) => `${v.key} (${v.compareAtPrice!.toFixed(2)} ≤ ${v.price.toFixed(2)})`))}`, 'variants');
  } else push('compare-at', 'ok', 'Giá gạch ngang lớn hơn giá bán', 'variants');

  // Không đăng sản phẩm giá 0 lên store (template có thể để 0 cho seller tự đặt).
  const zeroPrice = active.filter((v) => v.price === 0);
  if (zeroPrice.length) push('price-zero', 'error', `Chưa có giá bán (0): ${sample(zeroPrice.map((v) => v.key))}. Nhập giá ở mục Option và giá`, 'variants');
  else push('price-zero', 'ok', 'Mọi biến thể có giá bán', 'variants');

  if (config.defaults.requiresShipping) {
    const zeroWeight = active.filter((v) => v.weightGrams === 0);
    if (zeroWeight.length) push('weight', 'warning', `Cân nặng 0 (phí ship sai): ${sample(zeroWeight.map((v) => v.key))}`, 'variants');
    else push('weight', 'ok', 'Cân nặng > 0 ở mọi biến thể', 'variants');
  }

  // Kho
  if (config.defaults.trackInventory) {
    const empty = config.defaults.oversell ? [] : active.filter((v) => v.quantity === 0);
    if (empty.length) push('stock', 'warning', `Kho bằng 0, khách sẽ thấy “hết hàng”: ${sample(empty.map((v) => v.key))}`, 'variants');
    else push('stock', 'ok', `Theo dõi kho: ${active.reduce((n, v) => n + (v.quantity ?? 0), 0).toLocaleString('vi-VN')} sản phẩm${config.defaults.oversell ? ', vẫn bán khi hết hàng' : ''}`, 'variants');
  }

  // Ảnh
  if (c.images.length === 0) push('images', 'error', 'Chưa có ảnh sản phẩm', 'images');
  else {
    const assigned = c.images.filter((i) => i.optionKey && i.optionValue !== null);
    const used = usedOptions(config, active);
    const bad = assigned.filter((i) => !used.some((o) => o.key === i.optionKey && o.values.includes(i.optionValue!)));
    if (bad.length) push('images-assign', 'warning', `${bad.length} ảnh gán cho giá trị không đăng (${bad.map((i) => i.optionValue).join(', ')})`, 'images');
    const keys = new Set(assigned.map((i) => i.optionKey));
    const missing: string[] = [];
    for (const k of keys) {
      const o = used.find((x) => x.key === k);
      if (!o) continue;
      for (const v of o.values) if (!assigned.some((i) => i.optionKey === k && i.optionValue === v)) missing.push(`${o.name} ${v}`);
    }
    if (missing.length) push('images', 'warning', `Có ${c.images.length} ảnh; chưa có ảnh cho ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? '…' : ''}`, 'images');
    else push('images', 'ok', keys.size ? `Có ${c.images.length} ảnh, mỗi ${[...keys].map((k) => used.find((o) => o.key === k)?.name ?? k).join(', ')} đã có ảnh` : `Có ${c.images.length} ảnh`, 'images');
  }

  // Danh mục
  if (config.defaults.category) push('category', 'ok', `Danh mục: ${config.defaults.category.name.split(' > ').pop()}`, 'template');
  else push('category', 'warning', 'Template chưa chọn danh mục Shopify (ảnh hưởng thuế và Google Shopping)', 'template');

  // Từ khoá cấm
  const block = c.keywordHits.filter((h) => h.level === 'BLOCK');
  const warn = c.keywordHits.filter((h) => h.level === 'WARN');
  for (const h of block) push(`kw-${h.keywordId}-${h.field}`, 'error', `Từ khoá cấm “${h.phrase}” trong ${h.label.toLowerCase()}`, 'keywords');
  for (const h of warn) push(`kw-${h.keywordId}-${h.field}`, 'warning', `Từ khoá cần lưu ý “${h.phrase}” trong ${h.label.toLowerCase()}`, 'keywords');
  if (!c.keywordHits.length) push('keywords', 'ok', 'Không có từ khoá cấm', 'keywords');

  // Store
  if (c.stores.length === 0) push('stores', 'error', 'Chọn ít nhất một store', 'stores');
  for (const s of c.stores) {
    if (s.status !== 'CONNECTED') push(`store-${s.id}`, 'error', `${s.name}: mất kết nối, liên hệ Admin`, 'stores');
    const missing = [...PUBLISH_SCOPES, ...(c.extraPublishScopes ?? [])].filter((x) => s.missingScopes.includes(x));
    if (config.defaults.trackInventory && s.grantedScopes) {
      const lack = STOCK_SCOPES.filter((x) => !s.grantedScopes!.includes(x));
      if (lack.length) push(`store-stock-${s.id}`, 'error', `${s.name}: app chưa có quyền ${lack.join(', ')} để ghi số lượng kho`, 'stores');
    }
    if (missing.length) push(`store-scope-${s.id}`, 'error', `${s.name}: thiếu quyền ${missing.join(', ')}`, 'stores');
  }
  const currencies = [...new Set(c.stores.map((s) => s.currency).filter(Boolean))];
  if (currencies.length > 1) {
    push('currency', 'warning', `Các store dùng tiền khác nhau (${currencies.join(', ')}); giá được đăng giữ nguyên con số, không quy đổi`, 'stores');
  }

  return out;
}

/** Các trường văn bản cần dò từ khoá cấm. */
export function keywordFields(title: string, content: RenderedContent, config: TemplateConfig, active: ComputedVariant[]): TextField[] {
  const used = usedOptions(config, active);
  return [
    { field: 'title', label: 'Tên sản phẩm', text: title },
    { field: 'description', label: 'Mô tả', text: htmlToText(content.descriptionHtml) },
    { field: 'seoTitle', label: 'SEO title', text: content.seoTitle },
    { field: 'seoDescription', label: 'Meta description', text: content.seoDescription },
    { field: 'handle', label: 'Handle', text: content.handle.replace(/-/g, ' ') },
    { field: 'tags', label: 'Tags', text: config.defaults.tags.join(', ') },
    { field: 'productType', label: 'Loại sản phẩm', text: config.defaults.productType },
    { field: 'vendor', label: 'Vendor', text: config.defaults.vendor },
    ...used.map((o) => ({ field: `option.${o.key}`, label: `Option ${o.name}`, text: o.values.join(', ') })),
  ];
}

export function summarize(checks: Check[]) {
  return {
    errors: checks.filter((c) => c.level === 'error').length,
    warnings: checks.filter((c) => c.level === 'warning').length,
  };
}
