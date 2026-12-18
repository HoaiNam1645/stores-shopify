import { MAX_VARIANTS, type TemplateConfig, type TemplateOption } from './template-config.js';

export interface ComputedVariant {
  /** Giá trị option nối bằng " / ", giống tiêu đề biến thể trên Shopify. */
  key: string;
  values: string[];
  groupId: string;
  groupName: string;
  price: number;
  compareAtPrice: number | null;
  cost: number | null;
  weightGrams: number;
  sku: string;
  disabled: boolean;
  /** Số lượng kho ghi khi đăng; null = không theo dõi kho. */
  quantity: number | null;
  /** Trường nào đang bị sửa riêng ở lớp 3. */
  overridden: { price: boolean; compareAtPrice: boolean; weightGrams: boolean; sku: boolean; disabled: boolean; quantity: boolean };
}

export interface Issue {
  /** Nơi sửa: options, groups, surcharges, overrides, sku, content, personalization, variants */
  area: string;
  message: string;
}

export interface Analysis {
  variants: ComputedVariant[];
  variantCount: number;
  disabledCount: number;
  priceMin: number | null;
  priceMax: number | null;
  errors: Issue[];
  warnings: Issue[];
  notes: Issue[];
}

export interface RenderContext {
  title: string;
  templateName: string;
  templateCode: string;
  storeName?: string;
  productCode?: string;
}

export const VARIANT_SEPARATOR = ' / ';
const TOKEN_RE = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

/** Bỏ dấu tiếng Việt, đ → d. */
export function stripDiacritics(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
}

export function slugify(s: string, max = 255): string {
  return stripDiacritics(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');
}

/** Mã SKU của một giá trị option: mã tự đặt, hoặc tự sinh (Sport Grey → SPORT-GREY). */
export function valueCode(option: TemplateOption, value: string): string {
  const v = option.values.find((x) => x.value === value);
  return v?.code || slugify(value, 20).toUpperCase();
}

function fill(template: string, vars: Record<string, string>): { text: string; unknown: string[] } {
  const unknown: string[] = [];
  const text = template.replace(TOKEN_RE, (whole, name: string) => {
    const key = name.toLowerCase();
    if (key in vars) return vars[key]!;
    unknown.push(name);
    return whole;
  });
  return { text, unknown };
}

const SKU_STATIC_TOKENS = ['template', 'product', 'prefix'];

export function skuTokens(config: TemplateConfig): string[] {
  return [...SKU_STATIC_TOKENS, ...config.options.map((o) => o.key)];
}

export function contentTokens(config: TemplateConfig): string[] {
  return ['title', 'template_name', 'store_name', 'price_min', 'price_max', ...config.options.map((o) => o.key)];
}

function cartesian(lists: string[][]): string[][] {
  return lists.reduce<string[][]>((acc, list) => acc.flatMap((prefix) => list.map((v) => [...prefix, v])), [[]]);
}

function matches(match: Record<string, string[]>, config: TemplateConfig, values: string[]): boolean {
  return config.options.every((o, i) => {
    const allowed = match[o.key];
    return !allowed || allowed.length === 0 || allowed.includes(values[i]!);
  });
}

function checkMatch(match: Record<string, string[]>, config: TemplateConfig, where: string, area: string, errors: Issue[]) {
  for (const [key, values] of Object.entries(match)) {
    const option = config.options.find((o) => o.key === key);
    if (!option) {
      errors.push({ area, message: `${where}: không có option mã "${key}"` });
      continue;
    }
    for (const v of values) {
      if (!option.values.some((x) => x.value === v)) {
        errors.push({ area, message: `${where}: "${v}" không có trong option ${option.name}` });
      }
    }
  }
}

function checkOptions(config: TemplateConfig, errors: Issue[]) {
  const keys = new Set<string>();
  const names = new Set<string>();
  for (const o of config.options) {
    if (keys.has(o.key)) errors.push({ area: 'options', message: `Mã option "${o.key}" bị trùng` });
    keys.add(o.key);
    const n = o.name.toLowerCase();
    if (names.has(n)) errors.push({ area: 'options', message: `Tên option "${o.name}" bị trùng` });
    names.add(n);
    const values = new Set<string>();
    const codes = new Set<string>();
    for (const v of o.values) {
      const lv = v.value.toLowerCase();
      if (values.has(lv)) errors.push({ area: 'options', message: `${o.name}: giá trị "${v.value}" bị trùng` });
      values.add(lv);
      if (v.code) {
        const lc = v.code.toLowerCase();
        if (codes.has(lc)) errors.push({ area: 'options', message: `${o.name}: mã SKU "${v.code}" bị trùng` });
        codes.add(lc);
      }
    }
  }
}

function checkPersonalization(config: TemplateConfig, errors: Issue[]) {
  const labels = new Set<string>();
  for (const f of config.personalization.fields) {
    const l = f.label.toLowerCase();
    if (labels.has(l)) errors.push({ area: 'personalization', message: `Trường "${f.label}" bị trùng nhãn` });
    labels.add(l);
    if ((f.type === 'select' || f.type === 'radio') && f.choices.length < 2) {
      errors.push({ area: 'personalization', message: `Trường "${f.label}": cần ít nhất 2 lựa chọn` });
    }
    if (f.type === 'image' && f.minFiles > f.maxFiles) {
      errors.push({ area: 'personalization', message: `Trường "${f.label}": số ảnh tối thiểu lớn hơn tối đa` });
    }
    if (f.min !== null && f.max !== null && f.min > f.max) {
      errors.push({ area: 'personalization', message: `Trường "${f.label}": giá trị nhỏ nhất lớn hơn lớn nhất` });
    }
    if (f.showWhen) checkMatch({ [f.showWhen.optionKey]: f.showWhen.values }, config, `Trường "${f.label}"`, 'personalization', errors);
  }
}

/** Tính toàn bộ biến thể và kiểm tra cấu hình. Không ném lỗi; mọi vấn đề nằm trong errors / warnings. */
export function analyze(config: TemplateConfig, ctx: Pick<RenderContext, 'templateCode' | 'productCode'>): Analysis {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const notes: Issue[] = [];

  checkOptions(config, errors);
  config.groups.forEach((g, i) => checkMatch(g.match, config, `Nhóm ${g.name || i + 1}`, 'groups', errors));
  config.surcharges.forEach((s, i) => checkMatch(s.match, config, `Phụ phí ${s.name || i + 1}`, 'surcharges', errors));
  checkPersonalization(config, errors);

  const optionOrder = config.options.map((o) => new Map(o.values.map((v, i) => [v.value, i])));

  // Lớp 1: nhóm biến thể, nhóm sau ghi đè nhóm trước.
  const owner = new Map<string, { values: string[]; groupIndex: number }>();
  let overlaps = 0;
  config.groups.forEach((g, gi) => {
    if (!g.enabled) return;
    const lists = config.options.map((o) => {
      const allowed = g.match[o.key];
      return o.values.map((v) => v.value).filter((v) => !allowed || allowed.length === 0 || allowed.includes(v));
    });
    const combos = cartesian(lists);
    if (combos.length === 0) warnings.push({ area: 'groups', message: `Nhóm ${g.name || gi + 1} không tạo ra biến thể nào` });
    for (const values of combos) {
      const key = values.join(VARIANT_SEPARATOR);
      if (owner.has(key)) overlaps++;
      owner.set(key, { values, groupIndex: gi });
    }
  });
  if (overlaps > 0) notes.push({ area: 'groups', message: `${overlaps} biến thể thuộc nhiều nhóm; nhóm đứng sau được dùng` });

  const ordered = [...owner.values()].sort((a, b) => {
    for (let i = 0; i < a.values.length; i++) {
      const d = optionOrder[i]!.get(a.values[i]!)! - optionOrder[i]!.get(b.values[i]!)!;
      if (d) return d;
    }
    return 0;
  });

  const overrides = new Map(config.overrides.map((o) => [o.key, o]));
  const unknownSkuTokens = new Set<string>();
  const variants: ComputedVariant[] = ordered.map(({ values, groupIndex }) => {
    const g = config.groups[groupIndex]!;
    // Lớp 2: phụ phí cộng dồn.
    let price = g.price;
    let compare = g.compareAtPrice;
    let weight = g.weightGrams;
    for (const s of config.surcharges) {
      if (!s.enabled || !matches(s.match, config, values)) continue;
      price += s.price;
      if (compare !== null) compare += s.compareAtPrice;
      weight += s.weightGrams;
    }
    const skuVars: Record<string, string> = {
      template: ctx.templateCode,
      product: ctx.productCode ?? '',
      prefix: g.skuPrefix,
    };
    config.options.forEach((o, i) => (skuVars[o.key] = valueCode(o, values[i]!)));
    const filled = fill(config.sku.pattern, skuVars);
    filled.unknown.forEach((t) => unknownSkuTokens.add(t));
    let sku = filled.text.replace(/\s+/g, '').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '');
    if (config.sku.uppercase) sku = sku.toUpperCase();

    // Lớp 3: sửa riêng.
    const key = values.join(VARIANT_SEPARATOR);
    const o = overrides.get(key);
    const round = (n: number) => Math.round(n * 100) / 100;
    return {
      key,
      values,
      groupId: g.id,
      groupName: g.name || `Nhóm ${groupIndex + 1}`,
      price: round(o?.price ?? Math.max(0, price)),
      compareAtPrice: o?.compareAtPrice ?? (compare === null ? null : round(Math.max(0, compare))),
      cost: g.cost,
      weightGrams: o?.weightGrams ?? Math.max(0, weight),
      sku: o?.sku ?? sku,
      disabled: o?.disabled ?? false,
      quantity: config.defaults.trackInventory ? (o?.quantity ?? config.defaults.stockQuantity) : null,
      overridden: {
        price: o?.price != null,
        compareAtPrice: o?.compareAtPrice != null,
        weightGrams: o?.weightGrams != null,
        sku: o?.sku != null,
        disabled: o?.disabled ?? false,
        quantity: o?.quantity != null,
      },
    };
  });

  for (const t of unknownSkuTokens) errors.push({ area: 'sku', message: `Biến {{${t}}} không dùng được trong SKU` });

  const stale = config.overrides.filter((o) => !owner.has(o.key)).length;
  if (stale) warnings.push({ area: 'overrides', message: `${stale} chỉnh sửa riêng không còn khớp biến thể nào (sẽ bị bỏ qua)` });

  const active = variants.filter((v) => !v.disabled);
  if (active.length === 0) errors.push({ area: 'variants', message: 'Không có biến thể nào được bật' });
  if (active.length > MAX_VARIANTS) {
    errors.push({ area: 'variants', message: `${active.length} biến thể, vượt giới hạn ${MAX_VARIANTS} của Shopify` });
  }

  const skuSeen = new Map<string, number>();
  for (const v of active) if (v.sku) skuSeen.set(v.sku, (skuSeen.get(v.sku) ?? 0) + 1);
  const dupSkus = [...skuSeen].filter(([, n]) => n > 1).map(([s]) => s);
  if (dupSkus.length) {
    errors.push({
      area: 'sku',
      message: `${dupSkus.length} SKU bị trùng (ví dụ ${dupSkus.slice(0, 3).join(', ')}). Thêm biến option vào mẫu SKU`,
    });
  }
  if (active.some((v) => !v.sku)) warnings.push({ area: 'sku', message: 'Có biến thể không có SKU' });

  const badCompare = active.filter((v) => v.compareAtPrice !== null && v.compareAtPrice <= v.price).length;
  if (badCompare) warnings.push({ area: 'variants', message: `${badCompare} biến thể có giá gạch ngang không lớn hơn giá bán` });
  const zeroPrice = active.filter((v) => v.price === 0).length;
  if (zeroPrice) warnings.push({ area: 'variants', message: `${zeroPrice} biến thể có giá 0` });
  if (config.defaults.requiresShipping) {
    const zeroWeight = active.filter((v) => v.weightGrams === 0).length;
    if (zeroWeight) warnings.push({ area: 'variants', message: `${zeroWeight} biến thể có cân nặng 0` });
  }

  for (const field of ['descriptionHtml', 'seoTitle', 'seoDescription', 'handle'] as const) {
    const unknown = fill(config.content[field], Object.fromEntries(contentTokens(config).map((t) => [t, '']))).unknown;
    for (const t of new Set(unknown)) errors.push({ area: 'content', message: `Biến {{${t}}} không tồn tại` });
  }

  const prices = active.map((v) => v.price);
  return {
    variants,
    variantCount: active.length,
    disabledCount: variants.length - active.length,
    priceMin: prices.length ? Math.min(...prices) : null,
    priceMax: prices.length ? Math.max(...prices) : null,
    errors,
    warnings,
    notes,
  };
}

export interface RenderedContent {
  descriptionHtml: string;
  seoTitle: string;
  seoDescription: string;
  handle: string;
}

/** Điền biến vào mô tả, SEO, handle. Biến option = danh sách giá trị đang dùng, cách nhau dấu phẩy. */
export function renderContent(config: TemplateConfig, analysis: Analysis, ctx: RenderContext): RenderedContent {
  const active = analysis.variants.filter((v) => !v.disabled);
  const vars: Record<string, string> = {
    title: ctx.title,
    template_name: ctx.templateName,
    store_name: ctx.storeName ?? '',
    price_min: analysis.priceMin?.toFixed(2) ?? '',
    price_max: analysis.priceMax?.toFixed(2) ?? '',
  };
  config.options.forEach((o, i) => {
    const used = new Set(active.map((v) => v.values[i]));
    vars[o.key] = o.values.map((v) => v.value).filter((v) => used.has(v)).join(', ');
  });
  return {
    descriptionHtml: fill(config.content.descriptionHtml, vars).text,
    seoTitle: fill(config.content.seoTitle, vars).text.slice(0, 255),
    seoDescription: fill(config.content.seoDescription, vars).text.slice(0, 500),
    handle: slugify(fill(config.content.handle, vars).text),
  };
}
