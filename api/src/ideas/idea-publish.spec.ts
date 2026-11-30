import { templateConfigSchema, type TemplateConfig } from '../templates/template-config.js';
import { TEMPLATE_PRESETS } from '../templates/template-presets.js';
import { allowedImageUrl, applyPriceRule, cleanIdeaTitle, imageOptionName, matchTemplate, normValue, planImages, priceWithRule, valueParts } from './idea-publish.js';
import type { FelineProductDetail } from './feline-ideas.client.js';

const shirt = (): TemplateConfig => templateConfigSchema.parse(TEMPLATE_PRESETS.find((p) => p.id === 'shirt')!.config);
const img = (n: string) => `https://p16-oec-general-useast5.ttcdn-us.com/tos/${n}~tplv.jpeg?t=${Math.random()}`;

/** Giống dữ liệu thật: Size gộp kiểu áo + size ("Hoodie - M"), ảnh theo màu. */
function tiktok(colors: string[], sizes: string[]): Pick<FelineProductDetail, 'images' | 'options' | 'variants'> {
  const variants: FelineProductDetail['variants'] = [];
  for (const c of colors)
    for (const s of sizes)
      variants.push({ sku_id: `${c}${s}`, sku: 'C009', options: { Color: c, Size: s }, price: 30, compare_at_price: null, inventory: 1, image: img(c), sold_30d: 0 });
  return { images: [img('main1'), img('main2'), img('Black')], options: [{ name: 'Color', values: colors }, { name: 'Size', values: sizes }], variants };
}

describe('cleanIdeaTitle', () => {
  it('bỏ tiền tố trong ngoặc vuông ở đầu, giữ phần còn lại', () => {
    expect(cleanIdeaTitle('[MADE IN US]  Custom Name Sweatshirt')).toBe('Custom Name Sweatshirt');
    expect(cleanIdeaTitle('[Made in US] [HOT] - Mama Shirt')).toBe('Mama Shirt');
    expect(cleanIdeaTitle('【New】Family Tee')).toBe('Family Tee');
    expect(cleanIdeaTitle('Mama [Bear] Shirt')).toBe('Mama [Bear] Shirt');
    expect(cleanIdeaTitle('[ONLY]')).toBe('[ONLY]');
  });
});

describe('normValue / valueParts', () => {
  it('lỗi chính tả, thứ tự từ, cách gọi khác của kiểu áo', () => {
    expect(normValue('White Cremic')).toBe(normValue('White Ceramic'));
    expect(normValue('Accent Light Pink')).toBe(normValue('Light Pink Accent'));
    expect(normValue('Sweater')).toBe(normValue('Sweatshirt'));
    expect(normValue('Sweashirt')).toBe(normValue('Sweatshirt'));
    expect(normValue('Tshirt')).toBe(normValue('T-Shirt'));
    expect(normValue('40oz with White Handle')).toBe(normValue('40oz White Handle'));
    expect(normValue('Dark Header')).toBe(normValue('Dark Heather'));
    expect(normValue('Black')).not.toBe(normValue('Black Accent'));
  });
  it('chuẩn hoá hoa thường, khoảng trắng, gray/grey, XXL/2XL', () => {
    expect(normValue('Sport Gray')).toBe(normValue('sport grey'));
    expect(normValue('XXL')).toBe('2xl');
    expect(normValue('Small')).toBe('s');
  });
  it('tách giá trị gộp nhưng không tách T-shirt', () => {
    expect(valueParts('Sweatshirt -S')).toEqual(expect.arrayContaining(['sweatshirt', 's']));
    expect(valueParts('Sweatshirt -S')).not.toContain('tshirt');
    expect(valueParts('T-shirt - 2Xl')).toContain('tshirt');
    expect(valueParts('T-shirt - 2Xl')).toContain('2xl');
    expect(valueParts('Black / L')).toContain('black');
  });
});

describe('matchTemplate', () => {
  it('lọc màu, kiểu, size theo TikTok và báo giá trị bị bỏ', () => {
    const d = tiktok(['Black', 'White', 'Dark Chocolate'], ['Hoodie - S', 'Hoodie - M', 'Hoodie - XXL']);
    const m = matchTemplate(shirt(), d);
    const by = Object.fromEntries(m.options.map((o) => [o.key, o]));
    expect(by.style!.matched).toEqual(['Hoodie']);
    expect(by.color!.matched).toEqual(['Black', 'White']);
    expect(by.color!.dropped).toEqual(['Navy', 'Sport Grey']);
    expect(by.size!.matched).toEqual(['S', 'M', '2XL']);
    expect(m.excluded.color).toEqual(['Navy', 'Sport Grey']);
    expect(m.variantCount).toBe(1 * 2 * 3);
    expect(m.tiktokUnmatched).toEqual([{ name: 'Color', values: ['Dark Chocolate'] }]);
    expect(m.imageOptions.Black).toEqual({ optionKey: 'color', optionValue: 'Black' });
    expect(m.imageOptions['Dark Chocolate']).toBeUndefined();
    expect(m.warnings).toEqual([]);
  });

  it('tắt tổ hợp TikTok không bán dù từng giá trị đều có', () => {
    const d = tiktok(['Black'], ['Hoodie - S']);
    d.variants.push({ sku_id: 'x', sku: null, options: { Color: 'White', Size: 'Hoodie - M' }, price: 30, compare_at_price: null, inventory: 1, image: img('White'), sold_30d: 0 });
    d.options = [{ name: 'Color', values: ['Black', 'White'] }, { name: 'Size', values: ['Hoodie - S', 'Hoodie - M'] }];
    const m = matchTemplate(shirt(), d);
    // Còn Black/S và White/M; Black/M và White/S bị tắt.
    expect(m.variantCount).toBe(2);
    expect(m.disabledKeys.sort()).toEqual(['Hoodie / Black / M', 'Hoodie / White / S']);
  });

  it('option TikTok không có thì giữ nguyên option đó của template', () => {
    const d = tiktok(['Black', 'Navy'], []);
    d.options = [{ name: 'Color', values: ['Black', 'Navy'] }];
    d.variants = d.variants.length ? d.variants : [
      { sku_id: '1', sku: null, options: { Color: 'Black' }, price: 1, compare_at_price: null, inventory: 1, image: null, sold_30d: 0 },
      { sku_id: '2', sku: null, options: { Color: 'Navy' }, price: 1, compare_at_price: null, inventory: 1, image: null, sold_30d: 0 },
    ];
    const m = matchTemplate(shirt(), d);
    const by = Object.fromEntries(m.options.map((o) => [o.key, o]));
    expect(by.style!.status).toBe('unmatched');
    expect(by.size!.status).toBe('unmatched');
    expect(by.color!.matched).toEqual(['Black', 'Navy']);
    expect(m.disabledKeys).toEqual([]);
    expect(m.excluded).toEqual({ color: ['White', 'Sport Grey'] });
  });

  it('không khớp gì: không lọc, cảnh báo', () => {
    const d = tiktok(['Rainbow'], ['One Size']);
    const m = matchTemplate(shirt(), d);
    expect(m.excluded).toEqual({});
    expect(m.disabledKeys).toEqual([]);
    expect(m.variantCount).toBe(68);
    expect(m.warnings[0]).toMatch(/Không giá trị option nào/);
  });
});

describe('planImages', () => {
  it('ảnh chung trước, ảnh màu sau, bỏ trùng (khác query) và gán màu cho ảnh chung trùng ảnh màu', () => {
    const d = tiktok(['Black', 'White'], ['S']);
    expect(imageOptionName(d)).toBe('Color');
    const p = planImages(d);
    expect(p.map((x) => x.tiktokValue)).toEqual([null, null, 'Black', 'White']);
    expect(p[2]!.url).toContain('/Black~');
  });
  it('ảnh giống nhau mọi màu thì không coi là ảnh theo màu', () => {
    const d = tiktok(['Black', 'White'], ['S']);
    for (const v of d.variants) v.image = img('same');
    expect(imageOptionName(d)).toBeNull();
    expect(planImages(d)).toHaveLength(3);
  });
});

describe('allowedImageUrl', () => {
  it('chỉ CDN TikTok qua https', () => {
    expect(allowedImageUrl(img('a'))).toBe(true);
    expect(allowedImageUrl('http://p16-oec-general-useast5.ttcdn-us.com/a.jpg')).toBe(false);
    expect(allowedImageUrl('https://169.254.169.254/latest')).toBe(false);
    expect(allowedImageUrl('https://evil.com/x.ttcdn-us.com.jpg')).toBe(false);
    expect(allowedImageUrl('not a url')).toBe(false);
  });
});

describe('giá TikTok theo biến thể', () => {
  /** Áo như dữ liệu thật: Sweatshirt/Hoodie trong Size, giá tăng theo size; có option ghi chú tên cộng $3. */
  function priced(): Pick<FelineProductDetail, 'images' | 'options' | 'variants'> {
    const variants: FelineProductDetail['variants'] = [];
    const base: Record<string, number> = { 'Hoodie - S': 44, 'Hoodie - M': 45.5, 'Hoodie - XXL': 50.5 };
    for (const c of ['Black', 'White'])
      for (const [s, p] of Object.entries(base))
        for (const note of ['No name', 'Add Note/ Message us'])
          variants.push({ sku_id: `${c}${s}${note}`, sku: null, options: { Color: c, Size: s, 'Custom Name': note }, price: note === 'No name' ? p : p + 3, compare_at_price: s === 'Hoodie - S' ? 59.99 : note === 'No name' ? p : null, inventory: 1, image: null, sold_30d: 0 });
    return { images: [], options: [{ name: 'Color', values: ['Black', 'White'] }, { name: 'Size', values: Object.keys(base) }, { name: 'Custom Name', values: ['No name', 'Add Note/ Message us'] }], variants };
  }

  it('giữ giá theo size; dồn biến thể ghi chú tên thì lấy giá thấp nhất; giá gạch chỉ khi lớn hơn giá bán', () => {
    const m = matchTemplate(shirt(), priced());
    expect(m.prices['Hoodie / Black / S']).toEqual({ price: 44, compareAtPrice: 59.99, sources: 2, mixed: true });
    expect(m.prices['Hoodie / White / M']).toMatchObject({ price: 45.5, compareAtPrice: null });
    expect(m.prices['Hoodie / Black / 2XL']).toMatchObject({ price: 50.5, compareAtPrice: null });
    expect(Object.keys(m.prices)).toHaveLength(6);
    expect(m.unpriced).toEqual([]);
  });

  it('biến thể TikTok không có giá: báo thiếu giá, không tự đặt 0', () => {
    const d = priced();
    for (const v of d.variants) if (v.options.Color === 'White') v.price = null;
    const m = matchTemplate(shirt(), d);
    expect(m.unpriced.sort()).toEqual(['Hoodie / White / 2XL', 'Hoodie / White / M', 'Hoodie / White / S']);
    expect(Object.keys(m.prices)).toHaveLength(3);
  });

  it('quy tắc giá: %, cộng tiền, làm tròn .99 không bao giờ hạ giá', () => {
    expect(applyPriceRule(37, { mode: 'none', value: 0, round99: false })).toBe(37);
    expect(applyPriceRule(37, { mode: 'percent', value: 10, round99: false })).toBe(40.7);
    expect(applyPriceRule(37, { mode: 'amount', value: 3, round99: false })).toBe(40);
    expect(applyPriceRule(37, { mode: 'none', value: 0, round99: true })).toBe(37.99);
    expect(applyPriceRule(36.99, { mode: 'none', value: 0, round99: true })).toBe(36.99);
    expect(applyPriceRule(40.7, { mode: 'none', value: 0, round99: true })).toBe(40.99);
    expect(applyPriceRule(10, { mode: 'amount', value: -20, round99: false })).toBe(0);
  });

  it('giá gạch: mặc định giá bán × 1.3 (sau điều chỉnh, theo làm tròn); theo TikTok; không dùng', () => {
    const tp = { price: 37, compareAtPrice: 49, sources: 1, mixed: false };
    const rule = (over: object = {}) => ({ mode: 'none' as const, value: 0, round99: false, compare: { mode: 'multiply' as const, factor: 1.3 }, ...over });
    expect(priceWithRule(tp, rule())).toEqual({ price: 37, compareAtPrice: 48.1 });
    expect(priceWithRule({ ...tp, compareAtPrice: null }, rule())).toEqual({ price: 37, compareAtPrice: 48.1 });
    expect(priceWithRule(tp, rule({ mode: 'percent', value: 10, round99: true }))).toEqual({ price: 40.99, compareAtPrice: 53.99 });
    expect(priceWithRule(tp, rule({ compare: { mode: 'multiply', factor: 1.5 } }))).toEqual({ price: 37, compareAtPrice: 55.5 });
    // Theo TikTok: dùng giá gạch TikTok qua cùng điều chỉnh; không lớn hơn giá bán thì bỏ
    expect(priceWithRule(tp, rule({ mode: 'percent', value: 10, round99: true, compare: { mode: 'tiktok', factor: 1.3 } }))).toEqual({ price: 40.99, compareAtPrice: 53.99 });
    expect(priceWithRule({ price: 37.2, compareAtPrice: 37.5, sources: 1, mixed: false }, rule({ round99: true, compare: { mode: 'tiktok', factor: 1.3 } }))).toEqual({ price: 37.99, compareAtPrice: null });
    expect(priceWithRule({ ...tp, compareAtPrice: null }, rule({ compare: { mode: 'tiktok', factor: 1.3 } }))).toEqual({ price: 37, compareAtPrice: null });
    expect(priceWithRule(tp, rule({ compare: { mode: 'none', factor: 1.3 } }))).toEqual({ price: 37, compareAtPrice: null });
  });
});
