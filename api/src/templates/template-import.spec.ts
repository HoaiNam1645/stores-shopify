import { readFileSync } from 'node:fs';
import { analyze } from './template-engine.js';
import { ImportError, importTemplates, textToHtml } from './template-import.js';

const fixture = readFileSync(new URL('../../test/fixtures/team-thai-lich.json', import.meta.url), 'utf8');

describe('Nhập JSON "shopify_options" (Team Thái - Lịch)', () => {
  const [t] = importTemplates(fixture);

  it('giữ đúng option, giá trị có dấu nháy, mã SKU suy từ SKU gốc', () => {
    expect(t!.name).toBe('Team Thái - Lịch');
    expect(t!.code).toBe('CAL');
    expect(t!.kind).toBe('Lịch');
    expect(t!.config.options.map((o) => [o.key, o.name, o.values.map((v) => `${v.value}=${v.code}`)])).toEqual([
      ['style', 'Style', ['Wall Calendar=WALLCALENDAR', 'Desktop Calendar=DESKTOPCALENDAR']],
      ['material', 'Material', ['Matte=MATTE', 'Glossy=GLOSSY']],
      ['size', 'Size', ["11'' x 8.5''=11X85", "14'' x 11.5''=14X115", '10" x 5"=10X5']],
    ]);
  });

  it('chỉ sinh đúng 5 biến thể có thật, đúng từng giá; đối chiếu ngược khớp 5/5', () => {
    const a = analyze(t!.config, { templateCode: 'CAL', productCode: '0001' });
    const active = a.variants.filter((v) => !v.disabled);
    expect(active.map((v) => `${v.key}=${v.price}/${v.compareAtPrice}`).sort()).toEqual(
      [
        "Wall Calendar / Matte / 11'' x 8.5''=28.89/38.95",
        "Wall Calendar / Matte / 14'' x 11.5''=32.29/38.95",
        "Wall Calendar / Glossy / 11'' x 8.5''=29.74/38.95",
        "Wall Calendar / Glossy / 14'' x 11.5''=36.54/38.95",
        'Desktop Calendar / Matte / 10" x 5"=28.89/38.95',
      ].sort(),
    );
    expect(t!.report.verify).toEqual({ sourceVariants: 5, generatedVariants: 5, matched: 5, mismatches: [] });
    expect(t!.config.groups).toHaveLength(2);
    expect(a.errors).toEqual([]);
  });

  it('SKU thêm mã sản phẩm để không trùng giữa các sản phẩm, giữ đúng thứ tự gốc', () => {
    expect(t!.config.sku.pattern).toBe('{{template}}-{{product}}-{{material}}-{{size}}');
    const a = analyze(t!.config, { templateCode: 'CAL', productCode: '0007' });
    expect(a.variants.find((v) => v.key === "Wall Calendar / Glossy / 14'' x 11.5''")!.sku).toBe('CAL-0007-GLOSSY-14X115');
  });

  it('báo đúng các lỗi nội dung: mô tả áo, tag áo, danh mục Health & Beauty, thiếu product type', () => {
    const w = t!.report.warnings.join('\n');
    expect(w).toContain('Mô tả nói về áo nhưng template là lịch');
    expect(w).toContain('Tags (T-Shirts, Hoodies, Sweatshirts, Comfort colors) là của áo');
    expect(w).toContain('nhánh Health & Beauty, không hợp với lịch');
    expect(w).toContain('trùng SKU');
    expect(w).toContain('Chưa có Product type');
  });

  it('mô tả văn bản thường thành đoạn <p>; ghi rõ phần bỏ qua', () => {
    expect(t!.config.content.descriptionHtml.split('\n')).toHaveLength(6);
    expect(t!.config.content.descriptionHtml).toMatch(/^<p>Classic unisex tee/);
    expect(t!.report.ignored).toEqual(['single_product (đã có biến thể)']);
    expect(t!.config.defaults.category).toEqual({ id: 'gid://shopify/TaxonomyCategory/hb', name: 'hb' });
  });
});

describe('Các kiểu JSON khác', () => {
  it('sản phẩm Shopify REST: option1..3, giá chuỗi, grams, tags chuỗi, biến thể tắt', () => {
    const [t] = importTemplates({
      product: {
        title: 'Áo thun Gia đình',
        body_html: '<p>Áo cotton</p>',
        vendor: 'Macor',
        product_type: 'T-Shirt',
        tags: 'family, tee',
        options: [{ name: 'Color', values: ['Black', 'White'] }, { name: 'Size', values: ['S', 'M'] }],
        variants: [
          { option1: 'Black', option2: 'S', price: '19.99', compare_at_price: '24.99', sku: 'TS-BLK-S', grams: 180 },
          { option1: 'Black', option2: 'M', price: '19.99', compare_at_price: '24.99', sku: 'TS-BLK-M', grams: 180 },
          { option1: 'White', option2: 'S', price: '21.00', compare_at_price: '24.99', sku: 'TS-WHT-S', grams: 180 },
          { option1: 'White', option2: 'M', price: '19.99', compare_at_price: null, sku: 'TS-WHT-M', grams: 200, available: false },
        ],
      },
    });
    expect(t!.report.source).toBe('Sản phẩm Shopify');
    expect(t!.config.defaults).toMatchObject({ vendor: 'Macor', productType: 'T-Shirt', tags: ['family', 'tee'] });
    expect(t!.report.verify).toEqual({ sourceVariants: 3, generatedVariants: 3, matched: 3, mismatches: [] });
    expect(t!.report.mapped).toContain('1 biến thể đang tắt trong JSON: không đưa vào template');
    expect(t!.config.sku.pattern).toBe('{{template}}-{{product}}-{{color}}-{{size}}');
    expect(t!.config.options[0]!.values.map((v) => v.code)).toEqual(['BLK', 'WHT']);
  });

  it('sản phẩm Shopify GraphQL: variants.edges, selectedOptions, giá { amount }, cân theo kg', () => {
    const [t] = importTemplates({
      data: {
        product: {
          title: 'Cốc sứ',
          descriptionHtml: '<p>Cốc</p>',
          options: [{ name: 'Dung tích', optionValues: [{ name: '11oz' }, { name: '15oz' }] }],
          variants: {
            edges: [
              { node: { selectedOptions: [{ name: 'Dung tích', value: '11oz' }], price: { amount: '14.99' }, sku: 'MUG-11', inventoryItem: { measurement: { weight: { value: 0.35, unit: 'KILOGRAMS' } } } } },
              { node: { selectedOptions: [{ name: 'Dung tích', value: '15oz' }], price: { amount: '17.99' }, sku: 'MUG-15', inventoryItem: { measurement: { weight: { value: 0.45, unit: 'KILOGRAMS' } } } } },
            ],
          },
        },
      },
    });
    const a = analyze(t!.config, { templateCode: t!.code, productCode: '0001' });
    expect(a.variants.map((v) => `${v.key}=${v.price}/${v.weightGrams}g`)).toEqual(['11oz=14.99/350g', '15oz=17.99/450g']);
    expect(t!.code).toBe('MUG');
    expect(t!.report.verify.mismatches).toEqual([]);
  });

  it('chỉ có tiêu đề biến thể "A / B"; giá trị chưa liệt kê trong options thì tự thêm', () => {
    const [t] = importTemplates({
      name: 'Poster',
      options: [{ name: 'Size', values: ['A4'] }, { name: 'Frame', values: ['None'] }],
      variants: [
        { title: 'A4 / None', price: 10 },
        { title: 'A3 / None', price: 15 },
        { title: 'A3 / Black', price: 25 },
      ],
    });
    expect(t!.config.options.map((o) => o.values.map((v) => v.value))).toEqual([['A4', 'A3'], ['None', 'Black']]);
    expect(t!.report.verify).toMatchObject({ sourceVariants: 3, generatedVariants: 3, matched: 3 });
  });

  it('sản phẩm không biến thể (has_variants = false) → option Title / Default Title', () => {
    const [t] = importTemplates({ has_variants: false, single_product: { price: 28.95, sku: 'PROD-001' }, template: { name: 'Gối in ảnh' } });
    expect(t!.config.options).toHaveLength(1);
    expect(t!.config.options[0]!.values[0]!.value).toBe('Default Title');
    expect(t!.report.verify).toMatchObject({ sourceVariants: 1, matched: 1 });
  });

  it('template của chính hệ thống (xuất/nhập lại) giữ nguyên; mảng nhiều template', () => {
    const [own] = importTemplates(fixture);
    const many = importTemplates([{ name: own!.name, code: 'CAL2', kind: 'Lịch', config: own!.config }, JSON.parse(fixture)]);
    expect(many).toHaveLength(2);
    expect(many[0]!.report.source).toBe('Template Macor');
    expect(many[0]!.config).toEqual(own!.config);
    expect(importTemplates({ templates: [JSON.parse(fixture)] })).toHaveLength(1);
  });

  it('lỗi rõ ràng: JSON hỏng, quá 3 option, không có option', () => {
    expect(() => importTemplates('{ "a": ')).toThrow(ImportError);
    expect(() => importTemplates({ options: [1, 2, 3, 4].map((i) => ({ name: `O${i}`, values: ['x'] })), variants: [] })).toThrow('tối đa 3');
    expect(() => importTemplates({ name: 'x' })).toThrow('không thấy danh sách option');
  });

  it('SKU gốc không phân biệt màu: tự thêm màu vào mẫu và báo', () => {
    const [t] = importTemplates({
      name: 'Áo',
      options: [{ name: 'Color', values: ['Black', 'White'] }, { name: 'Size', values: ['S', 'M'] }],
      variants: [
        { options: ['Black', 'S'], price: 10, sku: 'TS-S' },
        { options: ['Black', 'M'], price: 10, sku: 'TS-M' },
        { options: ['White', 'S'], price: 10, sku: 'TS-S' },
        { options: ['White', 'M'], price: 10, sku: 'TS-M' },
      ],
    });
    expect(t!.config.sku.pattern).toBe('{{template}}-{{product}}-{{size}}-{{color}}');
    expect(t!.report.warnings).toContain('SKU gốc không phân biệt Color; đã thêm vào mẫu SKU để không trùng');
    expect(analyze(t!.config, { templateCode: 'TS', productCode: '0001' }).errors).toEqual([]);
  });

  it('textToHtml: giữ HTML có sẵn, thoát ký tự đặc biệt', () => {
    expect(textToHtml('<p>Đã có</p>')).toBe('<p>Đã có</p>');
    expect(textToHtml('a < b\n\nc & d')).toBe('<p>a &lt; b</p>\n<p>c &amp; d</p>');
  });
});
