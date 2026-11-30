import { templateConfigSchema } from '../templates/template-config.js';
import type { FelineProductDetail } from './feline-ideas.client.js';
import { normValue } from './idea-publish.js';
import { familiesOf, suggestTemplate, type SuggestTemplate } from './template-suggest.js';

const COLORS = ['Black', 'White', 'Sport Grey', 'Ash', 'Sand', 'Light Pink', 'Light Blue', 'Navy', 'Maroon', 'Red', 'Forest Green', 'Charcoal', 'Dark Heather', 'Dark Chocolate', 'Purple', 'Orange'];
const SIZES = ['S', 'M', 'L', 'XL', '2XL', '3XL'];
const vals = (xs: string[]) => xs.map((value) => ({ value }));

function tpl(code: string, name: string, kind: string, productType: string, options: { key: string; name: string; values: string[] }[], category = ''): SuggestTemplate {
  const config = templateConfigSchema.parse({
    options: options.map((o) => ({ key: o.key, name: o.name, values: vals(o.values) })),
    groups: [{ id: 'all', name: 'All', match: {}, price: 0, weightGrams: 300 }],
    defaults: { productType, category: category ? { id: 'gid://x', name: category } : null },
  });
  return { id: code, code, name, kind, config };
}

// Giống các template chuẩn đã tạo (rút gọn số màu cho dễ đọc).
const EMB3 = tpl('EMB3', 'Áo thêu 3 kiểu: T-shirt, Sweatshirt, Hoodie (US)', 'Áo', 'Embroidered Apparel', [
  { key: 'style', name: 'Style', values: ['T-Shirt', 'Sweatshirt', 'Hoodie'] },
  { key: 'color', name: 'Color', values: [...COLORS, 'Military Green', 'Irish Green'] },
  { key: 'size', name: 'Size', values: SIZES },
], 'Sweatshirts');
const EMBSH = tpl('EMBSH', 'Sweatshirt & Hoodie thêu (US)', 'Áo', 'Embroidered Sweatshirt', [
  { key: 'style', name: 'Style', values: ['Sweatshirt', 'Hoodie'] },
  { key: 'color', name: 'Color', values: [...COLORS, 'Military Green', 'Irish Green'] },
  { key: 'size', name: 'Size', values: SIZES },
], 'Sweatshirts');
const EMBQZ = tpl('EMBQZ', 'Quarter zip thêu, in tên tay áo (US)', 'Áo', 'Quarter Zip Sweatshirt', [
  { key: 'color', name: 'Color', values: ['White', 'Black', 'Ash', 'Sport Grey', 'Sand', 'Light Pink', 'Maroon', 'Forest Green', 'Navy'] },
  { key: 'size', name: 'Size', values: SIZES },
], 'Sweatshirts');
const TEECC = tpl('TEECC', 'Áo in Comfort Colors (US)', 'Áo', 'T-Shirt', [
  { key: 'color', name: 'Color', values: ['Black', 'White', 'Ivory', 'Pepper', 'Granite', 'Gray', 'Blue Jean', 'Chambray', 'Navy', 'Moss', 'Light Green', 'Bay', 'Espresso', 'Yam', 'Crimson', 'Blossom', 'Violet'] },
  { key: 'size', name: 'Size', values: SIZES },
], 'T-Shirts');
const MUG = tpl('MUG', 'Cốc sứ 11oz / 15oz (US)', 'Cốc', 'Mug', [
  { key: 'color', name: 'Color', values: ['White Ceramic', 'Black Ceramic', 'Black Accent', 'Red Accent', 'Light Pink Accent', 'Light Blue Accent', 'Light Green Accent', 'Green Accent', 'Blue Accent', 'Yellow Accent', 'Orange Accent'] },
  { key: 'size', name: 'Size', values: ['11oz', '15oz'] },
], 'Mugs');
const TUMB = tpl('TUMB', 'Bình giữ nhiệt 20oz / 40oz (US)', 'Bình', 'Tumbler', [
  { key: 'style', name: 'Style', values: ['20oz Skinny', '40oz with Black Handle', '40oz with White Handle', '40oz with Pink Handle'] },
], 'Tumblers');
const CALW = tpl('CALW', 'Lịch treo tường 2027 (US)', 'Lịch', 'Wall Calendar', [
  { key: 'size', name: 'Size', values: ['11" x 8.5"', '14" x 11.5"'] },
  { key: 'finish', name: 'Finish', values: ['Matte', 'Glossy'] },
], 'Wall Calendars');
const ALL = [EMB3, EMBSH, EMBQZ, TEECC, MUG, TUMB, CALW];

/** Sản phẩm TikTok: mọi tổ hợp của các option. */
function product(title: string, options: { name: string; values: (string | number)[] }[]): Pick<FelineProductDetail, 'title' | 'options' | 'variants'> {
  let combos: Record<string, string>[] = [{}];
  for (const o of options) combos = combos.flatMap((c) => o.values.map((v) => ({ ...c, [o.name]: String(v) })));
  return {
    title,
    options: options.map((o) => ({ name: o.name, values: o.values.map(String) })),
    variants: combos.map((c, i) => ({ sku_id: String(i), sku: null, options: c, price: 30, compare_at_price: null, inventory: 1, image: null, sold_30d: 0 })),
  };
}

describe('familiesOf', () => {
  it('đọc loại từ tên TikTok và template, loại cụ thể thắng loại chung', () => {
    expect([...familiesOf('[Made in US] Embroidered Gingerbread Cat Sweatshirt Christmas Crewneck')]).toEqual(['apparel']);
    expect([...familiesOf('Embroidered Emergency Department Quarter Zip, Pullover Jacket, ER Nurse Sweater')]).toEqual(['quarter_zip']);
    expect([...familiesOf('Bluti Fruti 40oz Tumbler with Handle, Insulated Travel Cup, Iced Coffee Cup')]).toEqual(['tumbler']);
    expect([...familiesOf('Funny Merry Titmas Mug, Adult Christmas Humor Cup')]).toEqual(['mug']);
    expect([...familiesOf('Lịch treo tường 2027 (US) Wall Calendar')]).toEqual(['calendar']);
    expect([...familiesOf('Cốc sứ 11oz / 15oz (US)')]).toEqual(['mug']);
    expect([...familiesOf('Bình giữ nhiệt 20oz / 40oz (US)')]).toEqual(['tumbler']);
    expect([...familiesOf('Gift for her 2026')]).toEqual([]);
  });
  it('"with" không làm lệch tên giá trị', () => {
    expect(normValue('40oz with White Handle')).toBe(normValue('40oz White Handle'));
  });
});

describe('suggestTemplate', () => {
  it('áo T-shirt/Sweatshirt/Hoodie gộp trong Size ("Hoodie - S"): tự chọn EMB3', () => {
    const sizes = ['Sweatshirt', 'Hoodie', 'T-shirt'].flatMap((s) => SIZES.map((z) => `${s} - ${z}`));
    const s = suggestTemplate(ALL, product('[Made in US] Embroidered Gingerbread Cat Sweatshirt Christmas Cat Lover Crewneck', [{ name: 'Color', values: COLORS.slice(0, 15) }, { name: 'Size', values: sizes }]));
    expect(s).toMatchObject({ templateId: 'EMB3', confidence: 'high' });
    expect(s.candidates[0]).toMatchObject({ covered: 270, total: 270 });
  });

  it('chỉ Sweatshirt và Hoodie: chọn EMBSH (vừa khít) thay vì EMB3', () => {
    const s = suggestTemplate(ALL, product('Embroidered Speech Therapist Sweatshirt, SLP Crewneck', [{ name: 'Color', values: COLORS }, { name: 'Size', values: SIZES }, { name: 'Style', values: ['Sweatshirt', 'Hoodie'] }]));
    expect(s).toMatchObject({ templateId: 'EMBSH', confidence: 'high' });
    expect(s.candidates.map((c) => c.templateId).slice(0, 2)).toEqual(['EMBSH', 'EMB3']);
  });

  it('quarter zip có option ghi chú tên: chọn EMBQZ, không chọn template áo có Style', () => {
    const s = suggestTemplate(ALL, product('[MADE IN US] Embroidered Emergency Department Quarter Zip, Personalized Name On Sleeve', [
      { name: 'Color', values: ['White', 'Black', 'Ash', 'Sport Grey', 'Sand', 'Light pink', 'Maroon', 'Forest Green', 'Navy'] },
      { name: 'Size', values: ['S', 'M', 'L', 'XL', 'XXL', '3XL'] },
      { name: 'Custom Name', values: ['Add Note/ Message us'] },
    ]));
    expect(s).toMatchObject({ templateId: 'EMBQZ', confidence: 'high' });
    const sh = s.candidates.find((c) => c.templateId === 'EMBSH');
    expect(sh?.blockers.join(' ')).toMatch(/Khác loại|Style/);
  });

  it('cốc có option mẫu thiết kế (Option 1, 2): vẫn chọn MUG; màu không có trong template thì cần xác nhận', () => {
    const ok = suggestTemplate(ALL, product('Funny Merry Titmas Mug, Adult Christmas Humor Cup', [{ name: 'Color', values: ['White Ceramic', 'Red Accent', 'Black Accent'] }, { name: 'Size', values: ['11 OZ', '15 OZ'] }]));
    expect(ok).toMatchObject({ templateId: 'MUG', confidence: 'high' });
    // TikTok viết sai "Cremic", đảo "Accent Light Pink": vẫn khớp
    const typo = suggestTemplate(ALL, product('[Made in US] Funny Dark Humor Coffee Mug', [
      { name: 'Design option', values: ['Option 1', 'Option 2', 'Option 3'] },
      { name: 'Color', values: ['White Cremic', 'Black Cremic', 'Red Accent', 'Accent Light Pink'] },
      { name: 'Size', values: ['11oz', '15oz'] },
    ]));
    expect(typo).toMatchObject({ templateId: 'MUG', confidence: 'high' });
    // Nửa số màu template không có: gợi ý MUG nhưng phải xác nhận
    const partial = suggestTemplate(ALL, product('Funny Coffee Mug', [{ name: 'Color', values: ['White Ceramic', 'Glitter Gold', 'Marble', 'Black Ceramic'] }, { name: 'Size', values: ['11oz', '15oz'] }]));
    expect(partial).toMatchObject({ templateId: 'MUG', confidence: 'medium' });
  });

  it('bình: thiết kế đánh số (1, 2…) không tính; "40oz White Handle" khớp "40oz with White Handle"', () => {
    const s = suggestTemplate(ALL, product('[MADE IN US] 20oz, 40oz Lonesome Dove Tumbler, Western Movie Gift', [{ name: 'Design', values: [1, 2, 3] }, { name: 'Size', values: ['20oz Skinny', '40oz White Handle', '40oz Black Handle'] }]));
    expect(s).toMatchObject({ templateId: 'TUMB', confidence: 'high' });
  });

  it('Comfort Colors: chọn TEECC, không chọn áo thêu dù cùng size', () => {
    const s = suggestTemplate(ALL, product('[Made in US] Funny Bluti Fruti Graphic Comfort Colors T-Shirt', [
      { name: 'Color', values: ['Violet', 'Black', 'White', 'Ivory', 'Pepper', 'Blue Jean', 'Moss', 'Gray', 'Navy', 'Light Green', 'Bay', 'Espresso', 'Chambray', 'Granite', 'Yam', 'Crimson', 'Blossom'] },
      { name: 'Size', values: SIZES },
    ]));
    expect(s).toMatchObject({ templateId: 'TEECC', confidence: 'high' });
  });

  it('không template nào khớp (poster): không chọn gì', () => {
    const s = suggestTemplate(ALL, product('Movie Poster, Canvas Print, Wall Art Decor', [{ name: 'Size', values: ['12x18', '16x24', '24x36'] }]));
    expect(s).toMatchObject({ templateId: null, confidence: 'low' });
  });

  it('khớp option nhưng tên khác loại: không tự chọn', () => {
    // Tên nói cốc, option lại là màu + size áo.
    const s = suggestTemplate(ALL, product('Funny Coffee Mug Gift', [{ name: 'Color', values: ['Black', 'White'] }, { name: 'Size', values: SIZES }]));
    expect(s.confidence).not.toBe('high');
  });

  it('tên không cho biết loại: chỉ gợi ý, cần xác nhận', () => {
    const s = suggestTemplate(ALL, product('Gift for her 2026', [{ name: 'Color', values: ['Black', 'White'] }, { name: 'Size', values: SIZES }, { name: 'Style', values: ['Sweatshirt', 'Hoodie'] }]));
    expect(s.templateId).toBe('EMBSH');
    expect(s.confidence).toBe('medium');
    expect(s.summary).toContain('không cho biết loại');
  });

  it('không có template nào: chọn tay', () => {
    expect(suggestTemplate([], product('Sweatshirt', [{ name: 'Size', values: SIZES }]))).toMatchObject({ templateId: null, confidence: 'low', candidates: [] });
  });
});
