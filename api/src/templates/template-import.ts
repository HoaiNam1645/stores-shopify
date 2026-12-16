import { MAX_OPTIONS, RESERVED_KEYS, templateConfigSchema, type TemplateConfig, type TemplateConfigInput } from './template-config.js';
import { analyze, slugify, stripDiacritics, VARIANT_SEPARATOR } from './template-engine.js';
import { BRAND_NAME } from '../common/brand.js';

/**
 * Nhập template từ JSON "linh hoạt": đọc nhiều kiểu dữ liệu sản phẩm/template phổ biến và đưa về
 * cấu hình template của hệ thống. Thuần hàm, không gọi mạng.
 *
 * Kiểu đọc được:
 * - Liệt kê biến thể: { options: [{name, values}], variants: [{options|option1..3|selectedOptions|title, price, sku…}] }
 *   (gồm định dạng "shopify_options": template, single_product, has_variants).
 * - Sản phẩm Shopify REST ({ product: {...} }) và GraphQL (variants.nodes / edges, optionValues, selectedOptions).
 * - Template của chính hệ thống: { name, code, kind, config } hoặc chỉ config.
 * - Nhiều template: mảng, { templates: [...] }, { products: [...] }.
 * Tên trường nhận cả camelCase và snake_case; giá nhận số, chuỗi hoặc { amount }.
 */

export interface ImportedTemplate {
  name: string;
  code: string;
  kind: string;
  notes: string;
  config: TemplateConfig;
  report: ImportReport;
}

export interface ImportReport {
  /** Kiểu JSON nhận ra. */
  source: string;
  /** Những gì đã chuyển (để người dùng đối chiếu). */
  mapped: string[];
  /** Cần xem lại trước khi dùng (nội dung sai loại, SKU dễ trùng…). */
  warnings: string[];
  /** Không chuyển được, đã bỏ qua. */
  ignored: string[];
  /** Đối chiếu ngược: biến thể sinh từ template mới so với JSON gốc. */
  verify: { sourceVariants: number; generatedVariants: number; matched: number; mismatches: string[] };
  /** Id danh mục Shopify cần tra tên (gán ở tầng service nếu tra được). */
  categoryId: string | null;
}

export class ImportError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Lấy trường theo nhiều tên (camelCase / snake_case / tên khác). */
function pick(o: Obj | undefined, ...names: string[]): unknown {
  if (!o) return undefined;
  for (const n of names) if (o[n] !== undefined && o[n] !== null) return o[n];
  return undefined;
}

function str(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number') return String(v);
  if (isObj(v)) return str(pick(v, 'name', 'value', 'title', 'label'));
  return '';
}

function money(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  if (isObj(v)) return money(pick(v, 'amount', 'value'));
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/[^0-9.-]/g, '')) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

function list(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (isObj(v)) {
    const nodes = pick(v, 'nodes');
    if (Array.isArray(nodes)) return nodes;
    const edges = pick(v, 'edges');
    if (Array.isArray(edges)) return edges.map((e) => (isObj(e) ? e.node : e));
  }
  return [];
}

function tagsOf(v: unknown): string[] {
  const raw = typeof v === 'string' ? v.split(',') : Array.isArray(v) ? v.map(str) : [];
  return [...new Set(raw.map((t) => String(t).trim()).filter(Boolean))].slice(0, 250);
}

function gramsOf(v: Obj): number | null {
  const g = pick(v, 'grams', 'weightGrams', 'weight_grams');
  if (g !== undefined) return Math.max(0, Math.round(Number(g)) || 0);
  const inv = pick(v, 'inventoryItem', 'inventory_item') as Obj | undefined;
  const meas = isObj(inv) ? (pick(inv, 'measurement') as Obj | undefined) : undefined;
  const wObj = isObj(meas) ? (pick(meas, 'weight') as Obj | undefined) : undefined;
  const w = wObj ? pick(wObj, 'value') : pick(v, 'weight');
  if (w === undefined) return null;
  const unit = (str(wObj ? pick(wObj, 'unit') : pick(v, 'weight_unit', 'weightUnit')) || 'g').toLowerCase();
  const n = Number(w);
  if (!Number.isFinite(n)) return null;
  const factor = unit.startsWith('k') ? 1000 : unit.startsWith('lb') || unit === 'pounds' ? 453.592 : unit.startsWith('o') ? 28.3495 : 1;
  return Math.max(0, Math.round(n * factor));
}

/** Mô tả là văn bản thường (không có thẻ) → mỗi dòng một đoạn <p>, để Shopify không dính thành một khối. */
export function textToHtml(s: string): string {
  if (!s.trim()) return '';
  if (/<[a-z][\s\S]*>/i.test(s)) return s.trim();
  const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return s
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => `<p>${esc(l)}</p>`)
    .join('\n');
}

/** Mã option: chữ thường, số, _; không trùng biến hệ thống, không trùng nhau. */
function optionKey(name: string, taken: Set<string>): string {
  let k = slugify(name, 24).replace(/-/g, '_') || 'option';
  if (!/^[a-z]/.test(k)) k = `o_${k}`;
  if (RESERVED_KEYS.includes(k)) k = `${k}_opt`;
  let out = k.slice(0, 30);
  for (let i = 2; taken.has(out); i++) out = `${k.slice(0, 27)}_${i}`;
  taken.add(out);
  return out;
}

/** Mã SKU gọn cho giá trị: chỉ chữ, số (11'' x 8.5'' → 11X85). */
function compactCode(value: string): string {
  return stripDiacritics(value).toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 20) || 'X';
}

// ------------------------------------------------------------------ nhận diện loại sản phẩm

/** Từ khoá nhận loại sản phẩm (Anh + Việt) và nhánh danh mục Shopify hợp lệ cho loại đó. */
const KINDS: { kind: string; words: RegExp; verticals: string[] }[] = [
  { kind: 'Lịch', words: /\b(calendars?|lich|planners?)\b/, verticals: ['os', 'hg'] },
  { kind: 'Áo', words: /\b(t ?shirts?|tees?|hoodies?|sweatshirts?|tank tops?|shirts?|ao thun|ao|jersey|cotton|unisex)\b/, verticals: ['aa'] },
  { kind: 'Cốc', words: /\b(mugs?|cups?|tumblers?|coc|ly)\b/, verticals: ['hg'] },
  { kind: 'Poster', words: /\b(posters?|canvas|prints?|tranh)\b/, verticals: ['hg', 'ae'] },
  { kind: 'Gối', words: /\b(pillows?|cushions?|goi)\b/, verticals: ['hg'] },
  { kind: 'Ốp điện thoại', words: /\b(phone cases?|op lung|op dien thoai)\b/, verticals: ['el'] },
];
const VERTICAL_NAME: Record<string, string> = {
  aa: 'Apparel & Accessories', ae: 'Arts & Entertainment', el: 'Electronics', hb: 'Health & Beauty', hg: 'Home & Garden', os: 'Office Supplies', tg: 'Toys & Games', sg: 'Sporting Goods', fr: 'Furniture', ha: 'Hardware',
};

function detectKind(text: string): string | null {
  const t = ` ${slugify(text, 5000).replace(/-/g, ' ')} `;
  const scores = KINDS.map((k) => ({ k, n: (t.match(new RegExp(k.words.source, 'g')) ?? []).length })).filter((x) => x.n > 0);
  scores.sort((a, b) => b.n - a.n);
  return scores[0]?.k.kind ?? null;
}

// ------------------------------------------------------------------ chuẩn hoá đầu vào

interface SourceVariant {
  values: string[];
  price: number | null;
  compareAtPrice: number | null;
  sku: string;
  grams: number | null;
  active: boolean;
}

interface SourceProduct {
  source: string;
  name: string;
  code: string;
  kind: string;
  notes: string;
  options: { name: string; values: string[] }[];
  variants: SourceVariant[];
  description: string;
  seoTitle: string;
  seoDescription: string;
  vendor: string;
  productType: string;
  tags: string[];
  categoryId: string | null;
  collections: string[];
  themeTemplate: string;
  status: 'DRAFT' | 'ACTIVE' | null;
  ignored: string[];
}

/** Tách các mục (một hay nhiều template) từ JSON gốc. */
export function splitItems(root: unknown): unknown[] {
  if (Array.isArray(root)) return root;
  if (isObj(root)) {
    const many = pick(root, 'templates', 'products', 'items');
    if (Array.isArray(many)) return many;
    const data = pick(root, 'data');
    if (isObj(data)) {
      const p = pick(data, 'product', 'products');
      if (p) return Array.isArray(p) ? p : list(p).length ? list(p) : [p];
    }
    return [root];
  }
  throw new ImportError('JSON phải là một object hoặc một mảng');
}

function variantValues(v: Obj, options: { name: string; values: string[] }[]): string[] | null {
  // 1) map tên option → giá trị
  const map = pick(v, 'options', 'optionValues', 'option_values');
  if (isObj(map)) {
    const vals = options.map((o) => str(map[o.name] ?? Object.entries(map).find(([k]) => k.toLowerCase() === o.name.toLowerCase())?.[1]));
    if (vals.every(Boolean)) return vals;
  }
  // 2) selectedOptions [{name, value}]
  const sel = pick(v, 'selectedOptions', 'selected_options');
  if (Array.isArray(sel)) {
    const vals = options.map((o) => str((sel.find((s) => isObj(s) && str(s.name).toLowerCase() === o.name.toLowerCase()) as Obj | undefined)?.value));
    if (vals.every(Boolean)) return vals;
  }
  // 3) mảng giá trị theo thứ tự option
  if (Array.isArray(map) && map.length === options.length) {
    const vals = map.map(str);
    if (vals.every(Boolean)) return vals;
  }
  // 4) option1..3
  const byIndex = options.map((_, i) => str(pick(v, `option${i + 1}`, `option_${i + 1}`)));
  if (byIndex.every(Boolean)) return byIndex;
  // 5) tiêu đề "A / B / C"
  const title = str(pick(v, 'title', 'name'));
  if (title) {
    const parts = title.split(/\s+\/\s+/);
    if (parts.length === options.length) return parts;
  }
  return null;
}

function normalize(item: unknown, index: number): SourceProduct | { own: Obj } {
  if (!isObj(item)) throw new ImportError(`Mục ${index + 1}: không phải object`);
  let o: Obj = item;
  // Template của chính hệ thống: có config.groups hoặc options[].key + groups.
  const cfg = pick(o, 'config');
  if (isObj(cfg) && Array.isArray(cfg.groups)) return { own: o };
  if (Array.isArray(o.groups) && Array.isArray(o.options)) return { own: { config: o } };

  let source = 'Danh sách option và biến thể';
  if (isObj(o.product)) {
    o = { ...(o.product as Obj), template: o.template };
    source = 'Sản phẩm Shopify';
  }
  const tpl = isObj(o.template) ? (o.template as Obj) : undefined;
  const meta = (...names: string[]) => pick(tpl, ...names) ?? pick(o, ...names);
  const ignored: string[] = [];

  // Option
  let options = list(pick(o, 'options', 'productOptions', 'product_options'))
    .filter(isObj)
    .map((op) => {
      const vals = list(pick(op, 'values', 'optionValues', 'option_values')).map(str).filter(Boolean);
      return { name: str(pick(op, 'name', 'title')), values: [...new Set(vals)] };
    })
    .filter((op) => op.name);

  const rawVariants = list(pick(o, 'variants', 'productVariants', 'product_variants')).filter(isObj);
  const hasVariants = pick(o, 'has_variants', 'hasVariants');
  const single = pick(o, 'single_product', 'singleProduct') as Obj | undefined;

  // Shopify dùng option "Title / Default Title" cho sản phẩm không có biến thể.
  const isDefault = options.length === 1 && options[0]!.name === 'Title' && options[0]!.values.length <= 1;
  let variants: SourceVariant[] = [];
  if (hasVariants === false || (!rawVariants.length && isObj(single)) || isDefault) {
    const s = isObj(single) ? single : (rawVariants[0] ?? {});
    options = [{ name: 'Title', values: ['Default Title'] }];
    variants = [{ values: ['Default Title'], price: money(pick(s, 'price')), compareAtPrice: money(pick(s, 'compare_at_price', 'compareAtPrice', 'compare_price')), sku: str(pick(s, 'sku')), grams: gramsOf(s), active: true }];
    if (rawVariants.length > 1) ignored.push(`${rawVariants.length} biến thể (has_variants = false)`);
    source = source === 'Sản phẩm Shopify' ? source : 'Sản phẩm không biến thể';
  } else {
    if (!options.length && rawVariants.length) {
      // Không có danh sách option: suy ra từ selectedOptions của biến thể đầu.
      const first = pick(rawVariants[0], 'selectedOptions', 'selected_options');
      if (Array.isArray(first)) options = first.filter(isObj).map((s) => ({ name: str(s.name), values: [] }));
    }
    if (!options.length) throw new ImportError(`Mục ${index + 1}: không thấy danh sách option (options)`);
    if (options.length > MAX_OPTIONS) throw new ImportError(`Mục ${index + 1}: có ${options.length} option, Shopify cho tối đa ${MAX_OPTIONS}`);
    if (isObj(single)) ignored.push('single_product (đã có biến thể)');
    let bad = 0;
    for (const v of rawVariants) {
      const values = variantValues(v, options);
      if (!values) {
        bad++;
        continue;
      }
      // Giá trị chưa có trong danh sách option thì thêm vào (một số nguồn không liệt kê đủ).
      values.forEach((val, i) => {
        if (!options[i]!.values.includes(val)) options[i]!.values.push(val);
      });
      const activeRaw = pick(v, 'is_active', 'isActive', 'active', 'enabled', 'available');
      variants.push({
        values,
        price: money(pick(v, 'price')),
        compareAtPrice: money(pick(v, 'compare_at_price', 'compareAtPrice', 'compare_price')),
        sku: str(pick(v, 'sku')),
        grams: gramsOf(v),
        active: activeRaw === undefined ? true : activeRaw === true || activeRaw === 'true' || activeRaw === 1,
      });
    }
    if (bad) ignored.push(`${bad} biến thể không đọc được giá trị option`);
    if (!variants.length) {
      // Chỉ có option, không có biến thể: coi như mọi tổ hợp đều bán, giá 0.
      ignored.push('Không có biến thể: tạo mọi tổ hợp, giá cần nhập lại');
    }
  }

  const description = str(meta('descriptionHtml', 'description_html', 'body_html', 'bodyHtml', 'description'));
  const seo = meta('seo') as Obj | undefined;
  const collectionsRaw = meta('collections', 'collectionHandles', 'collection_handles');
  const collections = list(collectionsRaw).map((c) => (isObj(c) ? str(pick(c, 'handle')) : str(c))).filter((h) => h && !h.startsWith('gid://'));
  const collectionIds = list(meta('collectionIds', 'collection_ids')).map(str).filter(Boolean);
  if (collectionIds.length) ignored.push(`${collectionIds.length} collection theo ID (template dùng handle; thêm lại trong tab Mặc định)`);
  const images = list(meta('images', 'media'));
  if (images.length) ignored.push(`${images.length} ảnh (ảnh chọn khi đăng sản phẩm, không lưu trong template)`);
  if (meta('shopifySite', 'shopify_site')) ignored.push('shopifySite');
  const cat = meta('categoryId', 'category_id', 'productCategory', 'category');
  const categoryId = isObj(cat) ? str(pick(cat, 'id')) || null : str(cat) || null;
  const statusRaw = str(meta('status')).toUpperCase();

  return {
    source: pick(o, 'mode') ? `${source} (${str(o.mode)})` : source,
    name: str(meta('name', 'title')) || `Template nhập ${index + 1}`,
    code: str(meta('code', 'handle')),
    kind: str(meta('kind')),
    notes: str(meta('notes')),
    options,
    variants,
    description,
    seoTitle: str(pick(seo, 'title')) || str(meta('seo_title', 'seoTitle', 'metafields_global_title_tag')),
    seoDescription: str(pick(seo, 'description')) || str(meta('seo_description', 'seoDescription', 'metafields_global_description_tag')),
    vendor: str(meta('vendor')),
    productType: str(meta('productType', 'product_type')),
    tags: tagsOf(meta('tags')),
    categoryId: categoryId && !categoryId.startsWith('gid://') ? `gid://shopify/TaxonomyCategory/${categoryId}` : categoryId,
    collections,
    themeTemplate: str(meta('themeTemplate', 'theme_template', 'templateSuffix', 'template_suffix')),
    status: statusRaw === 'ACTIVE' || statusRaw === 'DRAFT' ? statusRaw : null,
    ignored,
  };
}

// ------------------------------------------------------------------ dựng nhóm giá

interface Rect {
  /** Tập giá trị theo từng option. */
  sets: string[][];
  variants: SourceVariant[];
}

/**
 * Phủ đúng tập biến thể đang bán bằng ít "khối" (tích Descartes) nhất có thể theo cách tham lam:
 * nếu cả tập là một khối đầy đủ thì dùng luôn; không thì tách theo giá trị của option đầu, rồi đệ quy.
 * Nhờ vậy template không sinh thừa tổ hợp không có (ví dụ Desktop Calendar chỉ có Matte 10×5).
 */
function cover(variants: SourceVariant[], dims: number, depth = 0): Rect[] {
  if (!variants.length) return [];
  const sets = Array.from({ length: dims }, (_, i) => [...new Set(variants.map((v) => v.values[i]!))]);
  const full = sets.reduce((n, s) => n * s.length, 1);
  if (full === variants.length || depth >= dims) return [{ sets, variants }];
  const byFirst = new Map<string, SourceVariant[]>();
  for (const v of variants) byFirst.set(v.values[depth]!, [...(byFirst.get(v.values[depth]!) ?? []), v]);
  if (byFirst.size === 1) return cover(variants, dims, depth + 1);
  const parts = [...byFirst.values()].flatMap((group) => cover(group, dims, depth + 1));
  // Gộp lại các khối có cùng tập giá trị ở mọi option trừ option đang tách (ví dụ Black và White cùng size).
  const merged: Rect[] = [];
  for (const r of parts) {
    const m = merged.find((x) => x.sets.every((s, i) => i === depth || (s.length === r.sets[i]!.length && s.every((v) => r.sets[i]!.includes(v)))));
    if (m) {
      m.sets[depth] = [...m.sets[depth]!, ...r.sets[depth]!];
      m.variants.push(...r.variants);
    } else merged.push({ sets: r.sets.map((s) => [...s]), variants: [...r.variants] });
  }
  return merged;
}

function mode<T>(xs: T[]): T | undefined {
  const c = new Map<T, number>();
  for (const x of xs) c.set(x, (c.get(x) ?? 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

// ------------------------------------------------------------------ SKU

/** Suy mẫu SKU từ SKU gốc: tiền tố chung + mã giá trị option có mặt trong SKU. */
function inferSku(p: SourceProduct, keys: string[]) {
  const withSku = p.variants.filter((v) => v.sku);
  const codes: Record<string, Record<string, string>> = {};
  keys.forEach((k) => (codes[k] = {}));
  let prefix = '';
  const tokensOf = (sku: string) => sku.toUpperCase().split(/[-_\s/]+/).filter(Boolean);
  if (withSku.length >= 1) {
    const toks = withSku.map((v) => tokensOf(v.sku));
    const first = toks[0]![0];
    if (first && toks.every((t) => t[0] === first)) prefix = first;
    // Mã của giá trị = token có ở mọi SKU mang giá trị đó và không có ở SKU của giá trị khác cùng option.
    p.options.forEach((o, i) => {
      for (const val of o.values) {
        const mine = withSku.filter((v) => v.values[i] === val).map((v) => new Set(tokensOf(v.sku)));
        const others = withSku.filter((v) => v.values[i] !== val).map((v) => new Set(tokensOf(v.sku)));
        if (!mine.length) continue;
        const cand = [...mine[0]!].filter((t) => t !== prefix && mine.every((s) => s.has(t)) && !others.some((s) => s.has(t)));
        if (cand.length) codes[keys[i]!]![val] = cand[0]!;
      }
    });
  }
  // Option chỉ "có trong SKU" khi mọi giá trị đang bán đều tìm được mã; không thì mã tìm được là trùng hợp
  // (ví dụ 10X5 là mã của Size nhưng chỉ Desktop Calendar có) → bỏ.
  p.options.forEach((o, i) => {
    const sold = o.values.filter((val) => withSku.some((v) => v.values[i] === val));
    if (!sold.length || !sold.every((val) => codes[keys[i]!]![val])) codes[keys[i]!] = {};
  });
  // Option nào có mã trong SKU thì đưa vào mẫu, theo thứ tự xuất hiện trong SKU gốc.
  const used = keys.filter((k) => Object.keys(codes[k]!).length > 0);
  const sample = withSku[0] ? tokensOf(withSku[0].sku) : [];
  used.sort((a, b) => {
    const pos = (k: string) => sample.findIndex((t) => Object.values(codes[k]!).includes(t));
    return pos(a) - pos(b);
  });
  // Thêm option còn thiếu (theo thứ tự option) tới khi SKU không trùng giữa các biến thể đang bán.
  const inSku = [...used];
  const codeOf = (k: string, i: number, val: string) => codes[k]![val] ?? compactCode(val) + String(i);
  const unique = () => new Set(p.variants.map((v) => inSku.map((k) => codeOf(k, keys.indexOf(k), v.values[keys.indexOf(k)]!)).join('|'))).size === p.variants.length;
  const added: string[] = [];
  for (const [i, k] of keys.entries()) {
    if (unique()) break;
    if (!inSku.includes(k) && p.options[i]!.values.length > 1) {
      inSku.push(k);
      added.push(k);
    }
  }
  return { prefix, codes, pattern: ['{{template}}', '{{product}}', ...inSku.map((k) => `{{${k}}}`)].join('-'), hadSku: withSku.length > 0, inferred: used, added };
}

// ------------------------------------------------------------------ chuyển đổi

export function convertProduct(p: SourceProduct): ImportedTemplate {
  const mapped: string[] = [];
  const warnings: string[] = [];
  const taken = new Set<string>();
  const keys = p.options.map((o) => optionKey(o.name, taken));
  const active = p.variants.filter((v) => v.active);
  const inactive = p.variants.length - active.length;

  const sku = inferSku({ ...p, variants: active }, keys);
  const code = (p.code || sku.prefix || compactCode(p.name).slice(0, 6) || 'IMP').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20);

  const options = p.options.map((o, i) => ({
    key: keys[i]!,
    name: o.name,
    values: o.values.map((value) => ({ value, code: sku.codes[keys[i]!]![value] ?? compactCode(value), swatch: null })),
  }));

  // Nhóm giá phủ đúng tập biến thể đang bán.
  const source = active.length ? active : [];
  const rects = source.length ? cover(source, p.options.length) : [{ sets: p.options.map((o) => o.values), variants: [] }];
  const overrides: TemplateConfigInput['overrides'] = [];
  const groups = rects.map((r, gi) => {
    const price = mode(r.variants.map((v) => v.price ?? 0)) ?? 0;
    const compare = mode(r.variants.map((v) => v.compareAtPrice)) ?? null;
    const grams = mode(r.variants.map((v) => v.grams ?? 0)) ?? 0;
    for (const v of r.variants) {
      const o: NonNullable<TemplateConfigInput['overrides']>[number] = { key: v.values.join(VARIANT_SEPARATOR) };
      if ((v.price ?? 0) !== price) o.price = v.price ?? 0;
      if (v.compareAtPrice !== compare && v.compareAtPrice !== null) o.compareAtPrice = v.compareAtPrice;
      if ((v.grams ?? 0) !== grams && v.grams !== null) o.weightGrams = v.grams;
      if (Object.keys(o).length > 1) overrides.push(o);
    }
    const match = Object.fromEntries(keys.map((k, i) => [k, r.sets[i]!.length === p.options[i]!.values.length ? [] : r.sets[i]!]).filter(([, v]) => (v as string[]).length));
    const label = keys
      .map((k, i) => (r.sets[i]!.length === p.options[i]!.values.length ? '' : r.sets[i]!.join(', ')))
      .filter(Boolean)
      .join(' · ');
    return { id: `g${gi + 1}`, name: (label || 'Tất cả').slice(0, 100), match, price, compareAtPrice: compare, weightGrams: grams };
  });

  // Nội dung
  const description = textToHtml(p.description);
  if (p.description && description !== p.description.trim()) mapped.push('Mô tả là văn bản thường: đã chuyển mỗi dòng thành một đoạn <p>');

  const config = templateConfigSchema.parse({
    options,
    groups,
    surcharges: [],
    overrides,
    sku: { pattern: sku.pattern, uppercase: true },
    content: {
      descriptionHtml: description,
      seoTitle: p.seoTitle || '{{title}}',
      seoDescription: p.seoDescription,
      handle: '{{title}}',
    },
    defaults: {
      productType: p.productType,
      vendor: p.vendor,
      tags: p.tags,
      collections: p.collections,
      themeTemplate: p.themeTemplate,
      category: p.categoryId ? { id: p.categoryId, name: p.categoryId.split('/').pop()! } : null,
      ...(p.status ? { status: p.status } : {}),
      trackInventory: false,
    },
  } satisfies TemplateConfigInput);

  // Báo cáo những gì đã chuyển
  mapped.push(`${options.length} option: ${options.map((o) => `${o.name} (${o.values.length})`).join(', ')}`);
  mapped.push(`${active.length} biến thể → ${groups.length} nhóm giá${overrides.length ? `, ${overrides.length} biến thể có giá/cân nặng riêng` : ''}`);
  if (inactive) mapped.push(`${inactive} biến thể đang tắt trong JSON: không đưa vào template`);
  const full = p.options.reduce((n, o) => n * o.values.length, 1);
  if (active.length && active.length < full) mapped.push(`Chỉ ${active.length}/${full} tổ hợp tồn tại: nhóm giá chỉ phủ đúng các tổ hợp này`);
  mapped.push(`Mẫu SKU: ${sku.pattern}`);

  // Cảnh báo
  if (sku.hadSku) {
    warnings.push('SKU gốc không có mã sản phẩm nên mọi sản phẩm đăng từ template sẽ trùng SKU; đã thêm {{product}} (0001, 0002…) vào mẫu SKU');
  }
  if (sku.hadSku && sku.added.length) {
    warnings.push(`SKU gốc không phân biệt ${sku.added.map((k) => options.find((o) => o.key === k)!.name).join(', ')}; đã thêm vào mẫu SKU để không trùng`);
  }
  if (!p.variants.length) warnings.push('JSON không có biến thể: giá đang là 0, cần nhập giá');
  if (active.some((v) => v.price === null)) warnings.push('Có biến thể không có giá: đang để 0');
  const badCompare = active.filter((v) => v.compareAtPrice !== null && v.price !== null && v.compareAtPrice <= v.price);
  if (badCompare.length) warnings.push(`${badCompare.length} biến thể có giá gạch ngang không lớn hơn giá bán`);

  // Nội dung không khớp loại sản phẩm (ví dụ mô tả áo trên template lịch)
  const nameKind = p.kind || detectKind(`${p.name} ${p.options.flatMap((o) => o.values).join(' ')}`);
  const descKind = detectKind(p.description);
  const tagKind = detectKind(p.tags.join(' '));
  if (nameKind && descKind && descKind !== nameKind) warnings.push(`Mô tả nói về ${descKind.toLowerCase()} nhưng template là ${nameKind.toLowerCase()}: có thể chép nhầm mô tả`);
  if (nameKind && tagKind && tagKind !== nameKind) warnings.push(`Tags (${p.tags.slice(0, 4).join(', ')}) là của ${tagKind.toLowerCase()}, không phải ${nameKind.toLowerCase()}: sản phẩm có thể lọt vào collection tự động sai`);
  if (p.categoryId && nameKind) {
    const vertical = p.categoryId.split('/').pop()!.split('-')[0]!;
    const ok = KINDS.find((k) => k.kind === nameKind)?.verticals ?? [];
    if (ok.length && !ok.includes(vertical)) warnings.push(`Danh mục Shopify thuộc nhánh ${VERTICAL_NAME[vertical] ?? vertical}, không hợp với ${nameKind.toLowerCase()}`);
  }
  if (!p.categoryId) warnings.push('Chưa có danh mục Shopify');
  if (!p.productType) warnings.push('Chưa có Product type');

  // Đối chiếu ngược: biến thể sinh từ template mới phải khớp JSON gốc.
  const a = analyze(config, { templateCode: code, productCode: '0001' });
  const gen = new Map(a.variants.filter((v) => !v.disabled).map((v) => [v.key, v]));
  const mismatches: string[] = [];
  let matched = 0;
  for (const v of active) {
    const key = v.values.join(VARIANT_SEPARATOR);
    const g = gen.get(key);
    if (!g) {
      mismatches.push(`${key}: không có trong template`);
      continue;
    }
    const diffs: string[] = [];
    if ((v.price ?? 0) !== g.price) diffs.push(`giá ${v.price} ≠ ${g.price}`);
    if (v.compareAtPrice !== null && v.compareAtPrice !== g.compareAtPrice) diffs.push(`giá gạch ${v.compareAtPrice} ≠ ${g.compareAtPrice}`);
    if (diffs.length) mismatches.push(`${key}: ${diffs.join(', ')}`);
    else matched++;
  }
  if (active.length) for (const k of gen.keys()) if (!active.some((v) => v.values.join(VARIANT_SEPARATOR) === k)) mismatches.push(`${k}: template sinh thừa`);
  for (const e of a.errors) warnings.push(`Template còn lỗi: ${e.message}`);

  return {
    name: p.name.slice(0, 120),
    code,
    kind: (nameKind ?? '').slice(0, 60),
    notes: p.notes,
    config,
    report: {
      source: p.source,
      mapped,
      warnings,
      ignored: p.ignored,
      verify: { sourceVariants: active.length, generatedVariants: gen.size, matched, mismatches },
      categoryId: p.categoryId,
    },
  };
}

/** Template xuất từ chính hệ thống: chạy lại schema, giữ nguyên. */
function convertOwn(o: Obj, index: number): ImportedTemplate {
  const r = templateConfigSchema.safeParse(o.config);
  if (!r.success) throw new ImportError(`Mục ${index + 1}: config không hợp lệ (${r.error.issues[0]?.path.join('.')}: ${r.error.issues[0]?.message})`);
  const a = analyze(r.data, { templateCode: str(o.code) || 'IMP', productCode: '0001' });
  return {
    name: str(o.name) || `Template nhập ${index + 1}`,
    code: (str(o.code) || 'IMP').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20),
    kind: str(o.kind),
    notes: str(o.notes),
    config: r.data,
    report: {
      source: `Template ${BRAND_NAME}`,
      mapped: [`Giữ nguyên cấu hình: ${r.data.options.length} option, ${r.data.groups.length} nhóm giá, ${a.variantCount} biến thể`],
      warnings: a.errors.map((e) => `Template còn lỗi: ${e.message}`),
      ignored: [],
      verify: { sourceVariants: a.variantCount, generatedVariants: a.variantCount, matched: a.variantCount, mismatches: [] },
      categoryId: r.data.defaults.category?.id ?? null,
    },
  };
}

/** Đọc JSON (chuỗi hoặc đã parse) → danh sách template sẵn sàng tạo. */
export function importTemplates(input: unknown): ImportedTemplate[] {
  let root = input;
  if (typeof input === 'string') {
    try {
      root = JSON.parse(input);
    } catch (err) {
      throw new ImportError(`JSON không hợp lệ: ${(err as Error).message}`);
    }
  }
  const items = splitItems(root);
  if (!items.length) throw new ImportError('JSON không có template nào');
  if (items.length > 50) throw new ImportError(`Mỗi lần nhập tối đa 50 template (đang có ${items.length})`);
  return items.map((item, i) => {
    const n = normalize(item, i);
    return 'own' in n ? convertOwn(n.own, i) : convertProduct(n);
  });
}
