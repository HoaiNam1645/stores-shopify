import type { TemplateConfig } from '../templates/template-config.js';
import type { FelineProductDetail } from './feline-ideas.client.js';
import { matchTemplate } from './idea-publish.js';

/**
 * Tự nhận diện template cho một sản phẩm TikTok.
 *
 * Đăng hàng loạt mà chọn nhầm template là đăng sai cả sản phẩm, nên chỉ tự chọn khi chắc chắn:
 * - gần hết biến thể TikTok có biến thể tương ứng trong template (khớp option theo tên giá trị),
 * - tên sản phẩm và template cùng loại (áo, quarter zip, cốc, bình, lịch…),
 * - template không có chiều option mà TikTok không bán (ví dụ có Style nhưng TikTok không có Hoodie/Sweatshirt),
 * - không có template khác loại sát điểm.
 * Không chắc thì chỉ gợi ý, người đăng phải xác nhận; không khớp thì để chọn tay.
 */

export type Family = 'apparel' | 'quarter_zip' | 'mug' | 'tumbler' | 'calendar' | 'ornament' | 'poster' | 'blanket' | 'tote' | 'hat';

const FAMILY_LABEL: Record<Family, string> = {
  apparel: 'áo',
  quarter_zip: 'quarter zip',
  mug: 'cốc',
  tumbler: 'bình giữ nhiệt',
  calendar: 'lịch',
  ornament: 'ornament',
  poster: 'tranh, poster',
  blanket: 'chăn',
  tote: 'túi tote',
  hat: 'mũ',
};

const FAMILY_RULES: [Family, RegExp][] = [
  ['quarter_zip', /\b(quarter|quater|1\/4|half)[\s-]?zip/],
  ['tumbler', /\btumblers?\b|\bwater bottles?\b|\bbinh giu nhiet\b/],
  ['mug', /\bmugs?\b|\bcoffee cups?\b|\bceramic cups?\b|\bcoc\b/],
  ['calendar', /\bcalendars?\b|\blich\b/],
  ['ornament', /\bornaments?\b/],
  ['poster', /\bposters?\b|\bcanvas\b|\bwall art\b/],
  ['blanket', /\bblankets?\b/],
  ['tote', /\btote bags?\b|\btotes?\b/],
  ['hat', /\bhats?\b|\bbeanies?\b|\bbaseball caps?\b|\btrucker caps?\b/],
  ['apparel', /\bsweat?shirts?\b|\bcrewnecks?\b|\bhoodies?\b|\bsweaters?\b|\bpullovers?\b|\bt-?shirts?\b|\btees?\b|\bshirts?\b|\blong sleeves?\b|\bao\b/],
];

function plain(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd');
}

/** Loại sản phẩm đọc từ chữ (tên TikTok, hoặc tên + loại + danh mục của template). */
export function familiesOf(text: string): Set<Family> {
  const t = plain(text);
  const out = new Set<Family>();
  for (const [f, re] of FAMILY_RULES) if (re.test(t)) out.add(f);
  // Tên quarter zip luôn kèm "sweatshirt", bình kèm "cup": loại cụ thể hơn thắng.
  if (out.has('quarter_zip')) out.delete('apparel');
  if (out.has('tumbler')) out.delete('mug');
  return out;
}

/** Option TikTok riêng của từng sản phẩm (mẫu thiết kế, ghi chú tên): không dùng để chấm template. */
function isPerProductOption(o: { name: string; values: string[] }): boolean {
  if (/design|custom|note|message|personali|engrav/i.test(o.name)) return true;
  return o.values.length > 0 && o.values.every((v) => /^(design|option|style|version|mau|v)?\s*#?\s*\d+$/i.test(plain(v).trim()));
}

export type Confidence = 'high' | 'medium' | 'low';

export interface TemplateCandidate {
  templateId: string;
  name: string;
  code: string;
  score: number;
  /** Biến thể TikTok template bán được / tổng. */
  covered: number;
  total: number;
  /** Biến thể template còn lại sau khi khớp / tổng của template. */
  variantCount: number;
  templateVariantCount: number;
  families: Family[];
  /** Lý do (tiếng Việt) để người đăng hiểu vì sao. */
  reasons: string[];
  /** Có lý do không được tự chọn (khác loại, thiếu chiều option…). */
  blockers: string[];
}

export interface TemplateSuggestion {
  /** Template được chọn sẵn (high: tự chọn; medium: chọn sẵn nhưng cần xác nhận); null = chọn tay. */
  templateId: string | null;
  confidence: Confidence;
  /** Một câu giải thích cho người đăng. */
  summary: string;
  titleFamilies: Family[];
  candidates: TemplateCandidate[];
}

export interface SuggestTemplate {
  id: string;
  name: string;
  code: string;
  kind: string;
  config: TemplateConfig;
}

type Detail = Pick<FelineProductDetail, 'title' | 'options' | 'variants'>;

const pct = (n: number) => `${Math.round(n * 100)}%`;

function candidateFor(t: SuggestTemplate, d: Detail, titleFamilies: Set<Family>): TemplateCandidate {
  const m = matchTemplate(t.config, d);
  const total = m.tiktokTotal;
  const coverage = total ? m.tiktokCovered / total : 0;
  const reasons: string[] = [];
  const blockers: string[] = [];

  const families = familiesOf([t.name, t.kind, t.config.defaults.productType, t.config.defaults.category?.name ?? ''].join(' '));
  const agree = titleFamilies.size > 0 && families.size > 0 && [...titleFamilies].some((f) => families.has(f));
  const conflict = titleFamilies.size > 0 && families.size > 0 && !agree;
  if (agree) reasons.push(`Cùng loại ${[...families].map((f) => FAMILY_LABEL[f]).join(', ')}`);
  if (conflict) blockers.push(`Khác loại: sản phẩm là ${[...titleFamilies].map((f) => FAMILY_LABEL[f]).join(', ')}, template là ${[...families].map((f) => FAMILY_LABEL[f]).join(', ')}`);

  // Template có chiều option (≥ 2 giá trị) mà TikTok không có: sẽ đăng thêm kiểu/size TikTok không bán.
  const extraDims = m.options.filter((o) => o.status === 'unmatched' && t.config.options.find((c) => c.key === o.key)!.values.length > 1);
  for (const o of extraDims) blockers.push(`Template có ${o.name} nhưng sản phẩm TikTok không có`);

  // Option TikTok (trừ mẫu thiết kế, ghi chú) mà template không có giá trị nào.
  const structural = d.options.filter((o) => o.values.length > 1 && !isPerProductOption(o));
  const missing = structural.filter((o) => {
    const un = m.tiktokUnmatched.find((u) => u.name === o.name);
    return un && un.values.length === o.values.length;
  });
  for (const o of missing) blockers.push(`TikTok có ${o.name} (${o.values.slice(0, 3).join(', ')}…) nhưng template không có`);
  const optionFit = structural.length ? 1 - missing.length / structural.length : 1;

  // Độ "vừa": mỗi option template dùng bao nhiêu phần giá trị (ưu tiên template không thừa kiểu).
  const fits = m.options.map((o) => {
    const all = t.config.options.find((c) => c.key === o.key)!.values.length;
    if (o.status === 'unmatched') return all > 1 ? 0 : 1;
    return o.matched.length / all;
  });
  const precision = fits.length ? fits.reduce((a, b) => a + b, 0) / fits.length : 0;

  if (total) reasons.unshift(`Khớp ${m.tiktokCovered}/${total} biến thể TikTok (${pct(coverage)})`);
  let score = 0.55 * coverage + 0.25 * precision + 0.2 * optionFit;
  if (agree) score += 0.1;
  if (conflict) score -= 0.4;
  if (extraDims.length) score -= 0.15;

  return {
    templateId: t.id,
    name: t.name,
    code: t.code,
    score: Math.round(score * 1000) / 1000,
    covered: m.tiktokCovered,
    total,
    variantCount: m.variantCount,
    templateVariantCount: m.templateVariantCount,
    families: [...families],
    reasons,
    blockers,
  };
}

/** Ngưỡng tự chọn. Giữ chặt: sai một template là sai cả lô. */
const HIGH_COVERAGE = 0.9;
const MEDIUM_COVERAGE = 0.6;
const WEAK_COVERAGE = 0.3;
const CLOSE = 0.05;

export function suggestTemplate(templates: SuggestTemplate[], d: Detail): TemplateSuggestion {
  const titleFamilies = familiesOf(d.title);
  const all = templates.map((t) => candidateFor(t, d, titleFamilies)).sort((a, b) => b.score - a.score || b.covered - a.covered);
  const candidates = all.filter((c) => c.covered > 0).slice(0, 5);
  const best = candidates[0];
  const cov = (c: TemplateCandidate) => (c.total ? c.covered / c.total : 0);
  const base = { titleFamilies: [...titleFamilies], candidates };

  // Sản phẩm gốc không có option (List Ideas một giá): không so được biến thể, đoán theo loại sản phẩm trong tên.
  if (!d.options.length) {
    const same = all.filter((c) => c.families.some((f) => titleFamilies.has(f)));
    const pick = same[0];
    if (!pick) return { ...base, templateId: null, confidence: 'low', summary: 'Sản phẩm gốc không có biến thể và tên không cho biết loại sản phẩm. Chọn template tay.' };
    const label = [...titleFamilies].map((f) => FAMILY_LABEL[f]).join(', ');
    return {
      ...base,
      candidates: same.slice(0, 5),
      templateId: pick.templateId,
      confidence: 'medium',
      summary: `Gợi ý ${pick.code} theo loại sản phẩm (${label}); sản phẩm gốc không có biến thể nên cần xác nhận${same.length > 1 ? `; còn ${same.length - 1} template cùng loại` : ''}.`,
    };
  }

  const sameFamily = !!best && titleFamilies.size > 0 && best.families.some((f) => titleFamilies.has(f));
  // Khớp ít vẫn gợi ý (cần xác nhận) khi đúng loại sản phẩm, ví dụ TikTok viết sai tên màu.
  const enough = !!best && (cov(best) >= MEDIUM_COVERAGE || (sameFamily && cov(best) >= WEAK_COVERAGE));
  if (!best || !enough || best.blockers.some((b) => b.startsWith('Khác loại'))) {
    return {
      ...base,
      templateId: null,
      confidence: 'low',
      summary: best
        ? `Không template nào khớp đủ (tốt nhất ${best.code}: ${best.covered}/${best.total} biến thể). Chọn template tay.`
        : 'Không template nào khớp với option của sản phẩm. Chọn template tay.',
    };
  }

  // Template khác loại mà điểm sát nhau: không đoán.
  const rival = candidates.slice(1).find((c) => best.score - c.score <= CLOSE && !c.families.some((f) => best.families.includes(f)));
  const high = cov(best) >= HIGH_COVERAGE && best.blockers.length === 0 && sameFamily && !rival;
  if (high) {
    return { ...base, templateId: best.templateId, confidence: 'high', summary: `${best.code}: khớp ${best.covered}/${best.total} biến thể TikTok, cùng loại sản phẩm.` };
  }
  const why = [
    cov(best) < HIGH_COVERAGE ? `chỉ khớp ${best.covered}/${best.total} biến thể` : null,
    !sameFamily ? (titleFamilies.size ? 'tên sản phẩm khác loại template' : 'tên sản phẩm không cho biết loại') : null,
    rival ? `${rival.code} cũng sát điểm` : null,
    ...best.blockers,
  ].filter(Boolean);
  return { ...base, templateId: best.templateId, confidence: 'medium', summary: `Gợi ý ${best.code} nhưng cần xác nhận: ${why.join('; ')}.` };
}
