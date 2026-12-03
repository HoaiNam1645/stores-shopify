import { applyListing } from '../listings/listing-engine.js';
import type { TemplateConfig } from '../templates/template-config.js';
import type { FelineProductDetail } from './feline-ideas.client.js';

// ---------------------------------------------------------------------------
// Tên sản phẩm
// ---------------------------------------------------------------------------

/** Bỏ các cụm trong ngoặc vuông ở đầu tên TikTok ("[MADE IN US]", "【HOT】"), gộp khoảng trắng. */
export function cleanIdeaTitle(title: string): string {
  let t = title.replace(/\s+/g, ' ').trim();
  for (;;) {
    const next = t.replace(/^(\[[^\]]{0,60}\]|【[^】]{0,60}】)\s*[-–|:]?\s*/u, '');
    if (next === t) break;
    t = next;
  }
  return (t || title.trim()).slice(0, 255);
}

// ---------------------------------------------------------------------------
// Khớp giá trị option TikTok với template
// ---------------------------------------------------------------------------

const WORDS: Record<string, string> = {
  xxl: '2xl',
  xxxl: '3xl',
  xxxxl: '4xl',
  xxxxxl: '5xl',
  small: 's',
  medium: 'm',
  large: 'l',
  xlarge: 'xl',
  extralarge: 'xl',
  // Kiểu áo seller hay viết khác hoặc sai chính tả (cả giá trị, không phải một phần).
  sweater: 'sweatshirt',
  sweaters: 'sweatshirt',
  sweashirt: 'sweatshirt',
  sweatshirts: 'sweatshirt',
  crewneck: 'sweatshirt',
  hoodies: 'hoodie',
  tee: 'tshirt',
  tshirts: 'tshirt',
};

/** Từ viết sai hay gặp trong option TikTok, sửa theo từng từ. */
const TOKENS: Record<string, string> = {
  gray: 'grey',
  cremic: 'ceramic',
  ceramics: 'ceramic',
  steal: 'steel',
  header: 'heather',
  healther: 'heather',
  oragne: 'orange',
};

/**
 * So khớp không phân biệt hoa thường, dấu, khoảng trắng, gạch, thứ tự từ
 * ("Accent Light Pink" = "Light Pink Accent"); gray = grey; XXL = 2XL; bỏ chữ "with".
 */
export function normValue(s: string): string {
  const tokens = s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    // "T-shirt" là một từ
    .replace(/\bt-shirt/g, 'tshirt')
    .split(/[^a-z0-9]+/)
    .filter((t) => t && t !== 'with')
    .map((t) => TOKENS[t] ?? t)
    .sort();
  const n = tokens.join('');
  return WORDS[n] ?? n;
}

/**
 * Các phần của một giá trị TikTok. Seller hay gộp nhiều option vào một giá trị:
 * "Sweatshirt -S", "Hoodie - 2XL", "Black / L". Không tách "T-shirt" (gạch nối không có khoảng trắng).
 */
export function valueParts(v: string): string[] {
  const parts = [v, ...v.split(/\s+-\s*|\s*-\s+|[/|,()]+/)];
  return [...new Set(parts.map(normValue).filter(Boolean))];
}

export interface OptionMatch {
  key: string;
  name: string;
  /** matched: lọc theo TikTok; unmatched: TikTok không có giá trị nào của option này, giữ nguyên template. */
  status: 'matched' | 'unmatched';
  matched: string[];
  dropped: string[];
}

export interface TemplateMatch {
  /** Giá trị template không có trên TikTok, theo mã option (đưa thẳng vào listing input). */
  excluded: Record<string, string[]>;
  /** Tổ hợp có đủ giá trị nhưng TikTok không bán (ví dụ có Hoodie, có 3XL nhưng không có Hoodie 3XL). */
  disabledKeys: string[];
  options: OptionMatch[];
  /** Giá trị TikTok không khớp giá trị nào của template (template không có màu/size đó). */
  tiktokUnmatched: { name: string; values: string[] }[];
  /** Số biến thể còn lại sau khi lọc. */
  variantCount: number;
  /** Biến thể TikTok mà template bán được (đủ mọi option đã khớp) / tổng biến thể TikTok. */
  tiktokCovered: number;
  tiktokTotal: number;
  /** Giá TikTok theo khoá biến thể template (biến thể còn đăng và tìm được giá TikTok). */
  prices: Record<string, TikTokPrice>;
  /** Biến thể còn đăng nhưng không tìm được giá TikTok (dùng giá template). */
  unpriced: string[];
  templateVariantCount: number;
  /** Ảnh theo giá trị option TikTok → giá trị template để gán ảnh cho màu. */
  imageOptions: Record<string, { optionKey: string; optionValue: string }>;
  warnings: string[];
}

type Detail = Pick<FelineProductDetail, 'options' | 'variants'>;

/** Option TikTok quyết định ảnh biến thể (thường là màu): mỗi giá trị một ảnh, có ít nhất 2 ảnh khác nhau. */
export function imageOptionName(d: Detail): string | null {
  const candidates = d.options.filter((o) => {
    const byValue = new Map<string, Set<string>>();
    for (const v of d.variants) {
      const val = v.options[o.name];
      if (!val || !v.image) continue;
      const set = byValue.get(val) ?? new Set();
      set.add(imageKey(v.image));
      byValue.set(val, set);
    }
    if (byValue.size < 2) return false;
    if ([...byValue.values()].some((s) => s.size > 1)) return false;
    return new Set([...byValue.values()].map((s) => [...s][0])).size > 1;
  });
  return (candidates.find((o) => /colou?r|màu/i.test(o.name)) ?? candidates[0])?.name ?? null;
}

/** Ảnh TikTok trùng nhau khác tham số ký: so theo đường dẫn, bỏ query. */
export function imageKey(url: string): string {
  return url.split('?')[0]!;
}

export function matchTemplate(config: TemplateConfig, d: Detail): TemplateMatch {
  const base = applyListing(config, { excluded: {}, variants: [] }, { templateCode: 'X', productCode: '0' }).analysis.variants;
  const templateVariantCount = base.filter((v) => !v.disabled).length;
  const tiktokSets = d.variants.map((v) => new Set(Object.values(v.options).flatMap(valueParts)));
  const allTikTok = new Set(tiktokSets.flatMap((s) => [...s]));
  // Không có biến thể (dữ liệu thiếu): dùng giá trị option.
  if (!tiktokSets.length) for (const o of d.options) for (const v of o.values) for (const p of valueParts(v)) allTikTok.add(p);

  const options: OptionMatch[] = config.options.map((o) => {
    const matched = o.values.filter((v) => allTikTok.has(normValue(v.value))).map((v) => v.value);
    return matched.length
      ? { key: o.key, name: o.name, status: 'matched' as const, matched, dropped: o.values.map((v) => v.value).filter((v) => !matched.includes(v)) }
      : { key: o.key, name: o.name, status: 'unmatched' as const, matched: o.values.map((v) => v.value), dropped: [] };
  });
  const relevant = options.map((o, i) => (o.status === 'matched' ? i : -1)).filter((i) => i >= 0);
  const warnings: string[] = [];
  const excluded: Record<string, string[]> = {};
  for (const o of options) if (o.dropped.length) excluded[o.key] = o.dropped;

  // Tổ hợp: chỉ giữ biến thể mà TikTok bán đúng tổ hợp đó (theo các option đã khớp).
  const disabledKeys: string[] = [];
  let remaining = 0;
  if (relevant.length && tiktokSets.length) {
    for (const v of base) {
      if (v.disabled) continue;
      if (relevant.some((i) => options[i]!.dropped.includes(v.values[i]!))) continue;
      const need = relevant.map((i) => normValue(v.values[i]!));
      if (relevant.length > 1 && !tiktokSets.some((s) => need.every((n) => s.has(n)))) disabledKeys.push(v.key);
      else remaining++;
    }
  } else {
    remaining = base.filter((v) => !v.disabled && !relevant.some((i) => options[i]!.dropped.includes(v.values[i]!))).length;
  }

  // Sản phẩm gốc không có option (một giá): giữ mọi biến thể template, cùng một giá.
  if (!d.options.length && relevant.length === 0) {
    const priced = d.variants.filter((v) => typeof v.price === 'number' && v.price > 0);
    const price = priced.length ? Math.min(...priced.map((v) => v.price!)) : null;
    const cmp = priced.filter((v) => v.price === price && typeof v.compare_at_price === 'number' && v.compare_at_price > price!).map((v) => v.compare_at_price!);
    const prices: Record<string, TikTokPrice> = {};
    const unpriced: string[] = [];
    for (const v of base) {
      if (v.disabled) continue;
      if (price === null) unpriced.push(v.key);
      else prices[v.key] = { price, compareAtPrice: cmp.length ? Math.max(...cmp) : null, sources: 1, mixed: false };
    }
    return {
      excluded: {},
      disabledKeys: [],
      options: options.map((o) => ({ ...o, status: 'unmatched', matched: config.options.find((c) => c.key === o.key)!.values.map((v) => v.value), dropped: [] })),
      tiktokUnmatched: [],
      variantCount: templateVariantCount,
      templateVariantCount,
      tiktokCovered: 0,
      tiktokTotal: d.variants.length,
      prices,
      unpriced,
      imageOptions: {},
      warnings: ['Sản phẩm gốc không có biến thể: giữ mọi biến thể của template, cùng một giá'],
    };
  }

  // Template không có biến thể nào trùng: không lọc gì, để người đăng tự chọn.
  if (relevant.length === 0 || remaining === 0) {
    warnings.push(
      relevant.length === 0
        ? 'Không giá trị option nào của template khớp với sản phẩm TikTok; giữ toàn bộ biến thể của template'
        : 'Không tổ hợp nào của template khớp với sản phẩm TikTok; giữ toàn bộ biến thể của template',
    );
    return {
      excluded: {},
      disabledKeys: [],
      options: options.map((o) => ({ ...o, status: 'unmatched', matched: config.options.find((c) => c.key === o.key)!.values.map((v) => v.value), dropped: [] })),
      tiktokUnmatched: d.options.map((o) => ({ name: o.name, values: o.values })),
      variantCount: templateVariantCount,
      templateVariantCount,
      tiktokCovered: 0,
      tiktokTotal: d.variants.length,
      prices: {},
      unpriced: [],
      imageOptions: {},
      warnings,
    };
  }

  const templateNorm = new Set(config.options.flatMap((o) => o.values.map((v) => normValue(v.value))));
  const tiktokUnmatched = d.options
    .map((o) => ({ name: o.name, values: o.values.filter((v) => !valueParts(v).some((p) => templateNorm.has(p))) }))
    .filter((o) => o.values.length);

  return {
    excluded,
    disabledKeys,
    options,
    tiktokUnmatched,
    variantCount: remaining,
    templateVariantCount,
    tiktokCovered: coveredCount(config, base, relevant, tiktokSets),
    tiktokTotal: tiktokSets.length,
    ...tiktokPrices(base, options, relevant, disabledKeys, tiktokSets, d.variants),
    imageOptions: imageOptionsFor(config, d),
    warnings,
  };
}

export interface TikTokPrice {
  price: number;
  /** Giá gạch ngang TikTok khi lớn hơn giá bán; null = không có. */
  compareAtPrice: number | null;
  /** Số biến thể TikTok dồn vào biến thể này (> 1 khi template bỏ qua một option TikTok, ví dụ ghi chú tên). */
  sources: number;
  /** Các biến thể TikTok dồn vào có giá khác nhau (đã lấy giá thấp nhất). */
  mixed: boolean;
}

/**
 * Giá TikTok cho từng biến thể template còn đăng: lấy các biến thể TikTok cùng giá trị ở mọi option đã khớp.
 * Nhiều biến thể TikTok dồn vào một (option TikTok template không có, ví dụ "có in tên" +$3): lấy giá thấp nhất,
 * vì phần thêm đã nằm ở form cá nhân hoá. Giá gạch ngang chỉ lấy khi lớn hơn giá bán, không tự tạo.
 */
function tiktokPrices(
  base: { key: string; values: string[]; disabled: boolean }[],
  options: OptionMatch[],
  relevant: number[],
  disabledKeys: string[],
  tiktokSets: Set<string>[],
  variants: Detail['variants'],
): { prices: Record<string, TikTokPrice>; unpriced: string[] } {
  const prices: Record<string, TikTokPrice> = {};
  const unpriced: string[] = [];
  const off = new Set(disabledKeys);
  for (const v of base) {
    if (v.disabled || off.has(v.key) || relevant.some((i) => options[i]!.dropped.includes(v.values[i]!))) continue;
    const need = relevant.map((i) => normValue(v.values[i]!));
    const hits = variants.filter((tv, j) => typeof tv.price === 'number' && tv.price > 0 && need.every((n) => tiktokSets[j]!.has(n)));
    if (!hits.length) {
      unpriced.push(v.key);
      continue;
    }
    const price = Math.min(...hits.map((h) => h.price!));
    const compares = hits.filter((h) => h.price === price && typeof h.compare_at_price === 'number' && h.compare_at_price > price).map((h) => h.compare_at_price!);
    prices[v.key] = { price, compareAtPrice: compares.length ? Math.max(...compares) : null, sources: hits.length, mixed: hits.some((h) => h.price !== price) };
  }
  return { prices, unpriced };
}

// ---------------------------------------------------------------------------
// Điều chỉnh giá theo quy tắc của lô / lượt đăng
// ---------------------------------------------------------------------------

export interface CompareRule {
  /** multiply: giá bán × factor (mặc định 1.3); tiktok: giá gạch TikTok nếu có; none: không có giá gạch. */
  mode: 'multiply' | 'tiktok' | 'none';
  factor: number;
}

export interface PriceRule {
  /** none: giữ nguyên; percent: +value% (âm = giảm); amount: +value USD. */
  mode: 'none' | 'percent' | 'amount';
  value: number;
  /** Làm tròn lên x.99 (không bao giờ hạ giá), áp cho cả giá bán và giá gạch. */
  round99: boolean;
  /** Giá gạch ngang khi đăng. */
  compare: CompareRule;
}

export const DEFAULT_COMPARE: CompareRule = { mode: 'multiply', factor: 1.3 };
export const NO_RULE: PriceRule = { mode: 'none', value: 0, round99: false, compare: DEFAULT_COMPARE };

const cents = (n: number) => Math.round(n * 100) / 100;

function round99(p: number, on: boolean): number {
  return on && p > 0 && Math.round((p % 1) * 100) !== 99 ? cents(Math.floor(p) + 0.99) : p;
}

export function applyPriceRule(price: number, rule: Pick<PriceRule, 'mode' | 'value' | 'round99'>): number {
  const p = rule.mode === 'percent' ? price * (1 + rule.value / 100) : rule.mode === 'amount' ? price + rule.value : price;
  return round99(cents(Math.max(0, p)), rule.round99);
}

/**
 * Giá bán + giá gạch sau quy tắc. Giá gạch mặc định = giá bán (đã điều chỉnh) × 1.3; theo TikTok thì lấy giá gạch
 * TikTok qua cùng điều chỉnh. Giá gạch không lớn hơn giá bán thì bỏ.
 */
export function priceWithRule(tp: TikTokPrice, rule: PriceRule): { price: number; compareAtPrice: number | null } {
  const price = applyPriceRule(tp.price, rule);
  const c = rule.compare ?? DEFAULT_COMPARE;
  const cmp =
    c.mode === 'multiply'
      ? round99(cents(price * c.factor), rule.round99)
      : c.mode === 'tiktok' && tp.compareAtPrice !== null
        ? applyPriceRule(tp.compareAtPrice, rule)
        : null;
  return { price, compareAtPrice: cmp !== null && cmp > price ? cmp : null };
}

/**
 * Số biến thể TikTok có biến thể tương ứng trong template (mọi option đã khớp đều trùng giá trị,
 * và template không tắt tổ hợp đó). Dùng để chấm template nào hợp với sản phẩm.
 */
function coveredCount(config: TemplateConfig, base: { values: string[]; disabled: boolean }[], relevant: number[], tiktokSets: Set<string>[]): number {
  if (!relevant.length) return 0;
  const SEP = '\u0000';
  const combos = new Set(base.filter((v) => !v.disabled).map((v) => relevant.map((i) => normValue(v.values[i]!)).join(SEP)));
  const norms = relevant.map((i) => new Set(config.options[i]!.values.map((v) => normValue(v.value))));
  let covered = 0;
  for (const s of tiktokSets) {
    const cands = norms.map((set) => [...s].filter((p) => set.has(p)));
    if (cands.some((c) => !c.length)) continue;
    // Một giá trị TikTok có thể tách ra nhiều phần ("Hoodie - S"): thử mọi cách ghép (rất ít).
    const hit = (k: number, acc: string[]): boolean => (k === cands.length ? combos.has(acc.join(SEP)) : cands[k]!.some((c) => hit(k + 1, [...acc, c])));
    if (hit(0, [])) covered++;
  }
  return covered;
}

/** Giá trị option ảnh của TikTok → option + giá trị template có cùng tên (option khớp nhiều nhất thắng). */
function imageOptionsFor(config: TemplateConfig, d: Detail): TemplateMatch['imageOptions'] {
  const name = imageOptionName(d);
  if (!name) return {};
  const values = d.options.find((o) => o.name === name)?.values ?? [];
  let best: { key: string; map: Record<string, string> } | null = null;
  for (const o of config.options) {
    const byNorm = new Map(o.values.map((v) => [normValue(v.value), v.value]));
    const map: Record<string, string> = {};
    for (const tv of values) {
      const hit = valueParts(tv).map((p) => byNorm.get(p)).find(Boolean);
      if (hit) map[tv] = hit;
    }
    if (Object.keys(map).length && (!best || Object.keys(map).length > Object.keys(best.map).length)) best = { key: o.key, map };
  }
  if (!best) return {};
  return Object.fromEntries(Object.entries(best.map).map(([tv, value]) => [tv, { optionKey: best.key, optionValue: value }]));
}

// ---------------------------------------------------------------------------
// Ảnh
// ---------------------------------------------------------------------------

export interface PlannedImage {
  url: string;
  /** Giá trị option ảnh trên TikTok (ví dụ "Black"); null = ảnh chung. */
  tiktokValue: string | null;
}

/** Ảnh chung trước (đúng thứ tự TikTok), rồi ảnh riêng từng màu; bỏ ảnh trùng. */
export function planImages(d: Pick<FelineProductDetail, 'images' | 'options' | 'variants'>): PlannedImage[] {
  const out: PlannedImage[] = [];
  const index = new Map<string, number>();
  for (const url of d.images ?? []) {
    const k = imageKey(url);
    if (index.has(k)) continue;
    index.set(k, out.length);
    out.push({ url, tiktokValue: null });
  }
  const name = imageOptionName(d);
  if (!name) return out;
  const tagged = new Set<string>();
  for (const v of d.variants) {
    const val = v.options[name];
    if (!val || !v.image || tagged.has(val)) continue;
    tagged.add(val);
    const k = imageKey(v.image);
    const at = index.get(k);
    if (at === undefined) {
      index.set(k, out.length);
      out.push({ url: v.image, tiktokValue: val });
    } else if (out[at]!.tiktokValue === null) {
      // Ảnh chung cũng là ảnh của màu này: gán luôn (mỗi ảnh gán được một giá trị).
      out[at] = { ...out[at]!, tiktokValue: val };
    }
  }
  return out;
}

/** CDN ảnh TikTok được phép tải (chặn tải URL tuỳ ý từ server). */
const IMAGE_HOSTS = ['.ttcdn-us.com', '.tiktokcdn-us.com', '.tiktokcdn.com', '.ttcdn.com', '.ibyteimg.com', '.byteimg.com'];

export function allowedImageUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && IMAGE_HOSTS.some((h) => u.hostname.endsWith(h));
  } catch {
    return false;
  }
}
