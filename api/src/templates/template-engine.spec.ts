import { templateConfigSchema, type TemplateConfigInput } from './template-config.js';
import { analyze, renderContent, slugify } from './template-engine.js';

function config(partial: Partial<TemplateConfigInput> = {}) {
  return templateConfigSchema.parse({
    options: [
      { key: 'style', name: 'Style', values: [{ value: 'Unisex Tee', code: 'UT' }, { value: "Women's Tee", code: 'WT' }] },
      { key: 'color', name: 'Color', values: [{ value: 'Black', code: 'BLK' }, { value: 'White', code: 'WHT' }] },
      { key: 'size', name: 'Size', values: [{ value: 'S' }, { value: 'M' }, { value: '2XL' }] },
    ],
    groups: [{ id: 'g1', name: 'Mọi style', price: 24.99, compareAtPrice: 29.99, weightGrams: 180 }],
    sku: { pattern: '{{template}}-{{product}}-{{style}}-{{color}}-{{size}}' },
    ...partial,
  });
}
const ctx = { templateCode: 'TS', productCode: '0001' };

describe('analyze: lớp nhóm biến thể', () => {
  it('nhóm không giới hạn tạo đủ tổ hợp, theo thứ tự option', () => {
    const a = analyze(config(), ctx);
    expect(a.variantCount).toBe(12);
    expect(a.variants[0]!.key).toBe('Unisex Tee / Black / S');
    expect(a.variants[11]!.key).toBe("Women's Tee / White / 2XL");
    expect(a.errors).toEqual([]);
  });

  it('mỗi nhóm chọn tập con giá trị riêng (mỗi style có màu, size, giá riêng)', () => {
    const a = analyze(
      config({
        groups: [
          { id: 'g1', name: 'Unisex', match: { style: ['Unisex Tee'] }, price: 24.99, weightGrams: 180 },
          { id: 'g2', name: 'Women', match: { style: ["Women's Tee"], color: ['Black'], size: ['S', 'M'] }, price: 22.99, weightGrams: 150 },
        ],
      }),
      ctx,
    );
    expect(a.variantCount).toBe(6 + 2);
    expect(a.variants.find((v) => v.key === "Women's Tee / Black / M")!.price).toBe(22.99);
    expect(a.variants.some((v) => v.key === "Women's Tee / White / S")).toBe(false);
  });

  it('nhóm sau ghi đè nhóm trước và có ghi chú', () => {
    const a = analyze(
      config({
        groups: [
          { id: 'g1', price: 24.99, weightGrams: 180 },
          { id: 'g2', name: 'Size lớn', match: { size: ['2XL'] }, price: 27.99, weightGrams: 230 },
        ],
      }),
      ctx,
    );
    expect(a.variants.find((v) => v.key === 'Unisex Tee / Black / 2XL')!.price).toBe(27.99);
    expect(a.variants.find((v) => v.key === 'Unisex Tee / Black / S')!.price).toBe(24.99);
    expect(a.notes[0]!.message).toContain('4 biến thể thuộc nhiều nhóm');
  });

  it('nhóm tắt thì không tạo biến thể', () => {
    const a = analyze(config({ groups: [{ id: 'g1', enabled: false, price: 1, weightGrams: 1 }] }), ctx);
    expect(a.variantCount).toBe(0);
    expect(a.errors.map((e) => e.message)).toContain('Không có biến thể nào được bật');
  });
});

describe('analyze: phụ phí và sửa riêng', () => {
  it('phụ phí cộng dồn lên giá, giá gạch ngang và cân nặng', () => {
    const a = analyze(
      config({
        surcharges: [
          { id: 's1', name: '2XL+', match: { size: ['2XL'] }, price: 2, compareAtPrice: 2, weightGrams: 40 },
          { id: 's2', name: 'Màu trắng', match: { color: ['White'] }, price: 0.5 },
        ],
      }),
      ctx,
    );
    const v = a.variants.find((x) => x.key === 'Unisex Tee / White / 2XL')!;
    expect(v.price).toBe(27.49);
    expect(v.compareAtPrice).toBe(31.99);
    expect(v.weightGrams).toBe(220);
  });

  it('sửa riêng thắng mọi lớp; tắt biến thể không tính vào số lượng', () => {
    const a = analyze(
      config({
        overrides: [
          { key: 'Unisex Tee / Black / S', price: 19.99, sku: 'SPECIAL-1' },
          { key: 'Unisex Tee / White / S', disabled: true },
          { key: 'Không / còn / nữa', price: 1 },
        ],
      }),
      ctx,
    );
    const v = a.variants.find((x) => x.key === 'Unisex Tee / Black / S')!;
    expect(v).toMatchObject({ price: 19.99, sku: 'SPECIAL-1', overridden: { price: true, sku: true } });
    expect(a.variantCount).toBe(11);
    expect(a.disabledCount).toBe(1);
    expect(a.warnings.map((w) => w.message)).toContain('1 chỉnh sửa riêng không còn khớp biến thể nào (sẽ bị bỏ qua)');
  });
});

describe('analyze: SKU và kiểm tra lỗi', () => {
  it('SKU dùng mã giá trị, tự sinh mã khi trống, bỏ dấu gạch thừa', () => {
    const a = analyze(config({ sku: { pattern: '{{prefix}}-{{style}}-{{color}}-{{size}}', uppercase: true } }), ctx);
    expect(a.variants[0]!.sku).toBe('UT-BLK-S');
  });

  it('SKU trùng là lỗi', () => {
    const a = analyze(config({ sku: { pattern: '{{template}}-{{style}}', uppercase: true } }), ctx);
    expect(a.errors.some((e) => e.area === 'sku' && e.message.includes('bị trùng'))).toBe(true);
  });

  it('biến lạ trong SKU và mô tả là lỗi', () => {
    const a = analyze(
      config({ sku: { pattern: '{{template}}-{{colour}}', uppercase: true }, content: { descriptionHtml: '<p>{{titel}}</p>' } }),
      ctx,
    );
    expect(a.errors.map((e) => e.message)).toEqual(
      expect.arrayContaining(['Biến {{colour}} không dùng được trong SKU', 'Biến {{titel}} không tồn tại']),
    );
  });

  it('nhóm tham chiếu giá trị không có trong option là lỗi', () => {
    const a = analyze(config({ groups: [{ id: 'g1', match: { color: ['Pink'] }, price: 1, weightGrams: 1 }] }), ctx);
    expect(a.errors[0]!.message).toBe('Nhóm 1: "Pink" không có trong option Color');
  });

  it('cảnh báo giá gạch ngang không lớn hơn giá bán và cân nặng 0', () => {
    const a = analyze(config({ groups: [{ id: 'g1', price: 30, compareAtPrice: 30, weightGrams: 0 }] }), ctx);
    expect(a.warnings.map((w) => w.message)).toEqual(
      expect.arrayContaining(['12 biến thể có giá gạch ngang không lớn hơn giá bán', '12 biến thể có cân nặng 0']),
    );
  });

  it('vượt 2.048 biến thể là lỗi', () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ value: `V${i}` }));
    const a = analyze(
      templateConfigSchema.parse({
        options: [
          { key: 'a', name: 'A', values: many },
          { key: 'b', name: 'B', values: many },
        ],
        groups: [{ id: 'g', price: 1, weightGrams: 1 }],
        sku: { pattern: '{{a}}-{{b}}' },
      }),
      ctx,
    );
    expect(a.variantCount).toBe(2500);
    expect(a.errors.some((e) => e.message.includes('vượt giới hạn 2048'))).toBe(true);
  });

  it('trường cá nhân hoá: lựa chọn thiếu, điều kiện hiện sai', () => {
    const a = analyze(
      config({
        personalization: {
          enabled: true,
          fields: [
            { id: 'f1', label: 'Kiểu chữ', type: 'select', choices: ['A'] },
            { id: 'f2', label: 'Ảnh', type: 'image', minFiles: 3, maxFiles: 1, showWhen: { optionKey: 'style', values: ['Hoodie'] } },
          ],
        },
      }),
      ctx,
    );
    expect(a.errors.map((e) => e.message)).toEqual([
      'Trường "Kiểu chữ": cần ít nhất 2 lựa chọn',
      'Trường "Ảnh": số ảnh tối thiểu lớn hơn tối đa',
      'Trường "Ảnh": "Hoodie" không có trong option Style',
    ]);
  });
});

describe('renderContent', () => {
  it('điền biến, biến option là danh sách giá trị đang bật, handle bỏ dấu', () => {
    const c = config({
      content: {
        descriptionHtml: '<p>{{title}} có các kiểu: {{style}}. Giá từ ${{price_min}}</p>',
        seoTitle: '{{title}} | {{store_name}}',
        handle: '{{title}}',
      },
      overrides: [
        ...["Women's Tee / Black / S", "Women's Tee / Black / M", "Women's Tee / Black / 2XL"].map((key) => ({ key, disabled: true })),
        ...["Women's Tee / White / S", "Women's Tee / White / M", "Women's Tee / White / 2XL"].map((key) => ({ key, disabled: true })),
      ],
    });
    const a = analyze(c, ctx);
    const r = renderContent(c, a, { title: 'Áo thun Đôi bạn – Mẫu 1', templateName: 'Áo', templateCode: 'TS', storeName: 'Maconor' });
    expect(r.descriptionHtml).toBe('<p>Áo thun Đôi bạn – Mẫu 1 có các kiểu: Unisex Tee. Giá từ $24.99</p>');
    expect(r.seoTitle).toBe('Áo thun Đôi bạn – Mẫu 1 | Maconor');
    expect(r.handle).toBe('ao-thun-doi-ban-mau-1');
  });

  it('slugify', () => {
    expect(slugify('  Lịch để bàn 2027 — Gia đình!! ')).toBe('lich-de-ban-2027-gia-dinh');
  });
});
