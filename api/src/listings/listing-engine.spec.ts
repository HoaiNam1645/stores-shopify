import { normalizeKeyword } from '../keywords/keyword-matcher.js';
import { findKeywordHits } from '../keywords/keyword-matcher.js';
import { templateConfigSchema, type TemplateConfig } from '../templates/template-config.js';
import { TEMPLATE_PRESETS } from '../templates/template-presets.js';
import {
  applyListing,
  buildProductSetInput,
  keywordFields,
  localChecks,
  productCodeFor,
  renderListingContent,
  stockMap,
  stockToWrite,
  usedOptions,
  type FileRef,
  type StoreForCheck,
} from './listing-engine.js';
import type { ListingImageInput } from './listing-input.js';

const shirt = (): TemplateConfig => templateConfigSchema.parse(TEMPLATE_PRESETS.find((p) => p.id === 'shirt')!.config);
const ctx = { templateCode: 'TS', productCode: '0007' };
const none = { excluded: {}, variants: [] };
const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const img = (uploadId: string, optionKey: string | null = null, optionValue: string | null = null): ListingImageInput => ({ uploadId, alt: '', optionKey, optionValue });
const store = (over: Partial<StoreForCheck> = {}): StoreForCheck => ({ id: 's1', name: 'Store A', status: 'CONNECTED', currency: 'USD', missingScopes: [], ...over });

describe('applyListing', () => {
  it('không chọn gì thì giống hệt template', () => {
    const a = applyListing(shirt(), none, ctx);
    expect(a.active).toHaveLength(68);
    expect(a.problems).toEqual([]);
    expect(a.active[0]!.sku).toBe('TS-0007-UT-BLK-S');
  });

  it('bỏ một style và một màu: biến thể chứa chúng bị loại', () => {
    const a = applyListing(shirt(), { excluded: { style: ['Hoodie'], color: ['Sport Grey'] }, variants: [] }, ctx);
    // Unisex 3 màu × 6 size + Women 3 × 5
    expect(a.active).toHaveLength(18 + 15);
    expect(a.active.some((v) => v.values.includes('Hoodie') || v.values.includes('Sport Grey'))).toBe(false);
    expect(usedOptions(a.config, a.active).map((o) => o.values)).toEqual([
      ['Unisex Tee', "Women's Tee"],
      ['Black', 'White', 'Navy'],
      ['S', 'M', 'L', 'XL', '2XL', '3XL'],
    ]);
  });

  it('sửa giá riêng ghi đè template, kể cả phụ phí; tắt từng biến thể', () => {
    const a = applyListing(
      shirt(),
      { excluded: {}, variants: [{ key: 'Unisex Tee / Black / 2XL', price: 25.99, compareAtPrice: null, disabled: false }, { key: 'Unisex Tee / Black / S', price: null, compareAtPrice: null, disabled: true }] },
      ctx,
    );
    expect(a.active.find((v) => v.key === 'Unisex Tee / Black / 2XL')!.price).toBe(25.99);
    // Giá gạch ngang vẫn theo template + phụ phí
    expect(a.active.find((v) => v.key === 'Unisex Tee / Black / 2XL')!.compareAtPrice).toBe(31.99);
    expect(a.active.some((v) => v.key === 'Unisex Tee / Black / S')).toBe(false);
    expect(a.active).toHaveLength(67);
  });

  it('giá gạch ngang riêng = 0 nghĩa là không có giá gạch ngang', () => {
    const a = applyListing(shirt(), { excluded: {}, variants: [{ key: 'Hoodie / Navy / M', price: null, compareAtPrice: 0, disabled: false }] }, ctx);
    expect(a.active.find((v) => v.key === 'Hoodie / Navy / M')!.compareAtPrice).toBeNull();
  });

  it('giá trị hoặc biến thể không tồn tại được báo, không làm hỏng phần còn lại', () => {
    const a = applyListing(shirt(), { excluded: { color: ['Pink'], fabric: ['x'] }, variants: [{ key: 'Hoodie / Pink / S', price: 1, compareAtPrice: null, disabled: false }] }, ctx);
    expect(a.problems).toEqual(['Color: không có giá trị "Pink"', 'Template không có option mã "fabric"', 'Biến thể "Hoodie / Pink / S" không có trong template']);
    expect(a.active).toHaveLength(68);
  });

  it('bỏ hết giá trị của một option thì không còn biến thể', () => {
    const a = applyListing(shirt(), { excluded: { size: ['S', 'M', 'L', 'XL', '2XL', '3XL'] }, variants: [] }, ctx);
    expect(a.active).toHaveLength(0);
  });

  it('mã sản phẩm 4 chữ số', () => {
    expect(productCodeFor(7)).toBe('0007');
    expect(productCodeFor(12345)).toBe('12345');
  });
});

describe('buildProductSetInput', () => {
  const build = (images: ListingImageInput[], files: Map<string, FileRef>, excluded: Record<string, string[]> = {}) => {
    const a = applyListing(shirt(), { excluded, variants: [] }, ctx);
    const content = renderListingContent(a.config, a.analysis, { title: 'Áo Gia đình', templateName: 'Áo thun', templateCode: 'TS', storeName: 'Store A' });
    return buildProductSetInput({ config: a.config, active: a.active, content, title: 'Áo Gia đình', handle: 'ao-gia-dinh', status: 'ACTIVE', images, files });
  };

  it('option chỉ gồm giá trị đang đăng; mỗi biến thể đủ giá, SKU, cân nặng, tồn kho tắt', () => {
    const input = build([img(U1)], new Map([[U1, { originalSource: 'https://staged/1' }]]), { style: ['Hoodie', "Women's Tee"] });
    expect(input.productOptions).toEqual([
      { name: 'Style', position: 1, values: [{ name: 'Unisex Tee' }] },
      { name: 'Color', position: 2, values: ['Black', 'White', 'Navy', 'Sport Grey'].map((name) => ({ name })) },
      { name: 'Size', position: 3, values: ['S', 'M', 'L', 'XL', '2XL', '3XL'].map((name) => ({ name })) },
    ]);
    expect(input.variants).toHaveLength(24);
    expect(input.variants[0]).toEqual({
      position: 1,
      optionValues: [
        { optionName: 'Style', name: 'Unisex Tee' },
        { optionName: 'Color', name: 'Black' },
        { optionName: 'Size', name: 'S' },
      ],
      price: '24.99',
      compareAtPrice: '29.99',
      taxable: true,
      inventoryPolicy: 'CONTINUE',
      inventoryItem: { sku: 'TS-0007-UT-BLK-S', tracked: false, requiresShipping: true, measurement: { weight: { value: 180, unit: 'GRAMS' } } },
    });
    expect(input).not.toHaveProperty('metafields');
    expect(input).not.toHaveProperty('collections');
    expect(input.templateSuffix).toBe('personalized');
    expect(input.seo.title).toBe('Áo Gia đình | Store A');
    expect(input.descriptionHtml).toContain('Kiểu: Unisex Tee.');
  });

  it('ảnh gán màu đi theo đúng biến thể; ảnh đã có trên store dùng lại theo id', () => {
    const files = new Map<string, FileRef>([
      [U1, { id: 'gid://shopify/MediaImage/1' }],
      [U2, { originalSource: 'https://staged/2' }],
    ]);
    const input = build([img(U1, 'color', 'Black'), img(U2, 'color', 'White')], files);
    expect(input.files).toEqual([{ id: 'gid://shopify/MediaImage/1' }, { originalSource: 'https://staged/2', contentType: 'IMAGE', alt: 'Áo Gia đình' }]);
    const v = (key: string) => input.variants.find((x) => x.optionValues.map((o) => o.name).join(' / ') === key)!;
    expect(v('Unisex Tee / Black / M').file).toEqual({ id: 'gid://shopify/MediaImage/1' });
    expect(v('Hoodie / White / XL').file).toEqual({ originalSource: 'https://staged/2', contentType: 'IMAGE', alt: 'Áo Gia đình' });
    expect(v('Hoodie / Navy / XL')).not.toHaveProperty('file');
  });
});

describe('localChecks', () => {
  const run = (over: Partial<Parameters<typeof localChecks>[0]> = {}, excluded: Record<string, string[]> = {}) => {
    const applied = applyListing(shirt(), { excluded, variants: [] }, ctx);
    return localChecks({ title: 'Áo thun Gia đình', templateKind: 'Áo', otherKinds: ['Cốc', 'Lịch'], applied, images: [img(U1)], keywordHits: [], stores: [store()], ...over });
  };
  const levels = (checks: ReturnType<typeof run>) => checks.filter((c) => c.level !== 'ok').map((c) => `${c.level}:${c.id}`);

  it('mẫu áo thun chuẩn, có ảnh, một store: không lỗi, chỉ cảnh báo danh mục', () => {
    expect(levels(run())).toEqual(['warning:category']);
  });

  it('tên ghi loại khác template thì cảnh báo; có cả hai loại thì thôi', () => {
    expect(levels(run({ title: 'Cốc sứ in tên' }))).toContain('warning:title-kind');
    expect(levels(run({ title: 'Áo và cốc đôi' }))).not.toContain('warning:title-kind');
    // Template chưa đặt loại: không so
    expect(levels(run({ title: 'Cốc sứ in tên', templateKind: '' }))).not.toContain('warning:title-kind');
  });

  it('thiếu ảnh, thiếu store, store mất kết nối hoặc thiếu quyền là lỗi', () => {
    expect(levels(run({ images: [] }))).toContain('error:images');
    expect(levels(run({ stores: [] }))).toContain('error:stores');
    expect(levels(run({ stores: [store({ status: 'TOKEN_ERROR' })] }))).toContain('error:store-s1');
    expect(levels(run({ stores: [store({ missingScopes: ['write_files', 'read_reports'] })] }))).toContain('error:store-scope-s1');
    // Thiếu read_reports không chặn đăng
    expect(levels(run({ stores: [store({ missingScopes: ['read_reports'] })] }))).toEqual(['warning:category']);
  });

  it('store khác tiền tệ thì cảnh báo', () => {
    expect(levels(run({ stores: [store(), store({ id: 's2', name: 'Store B', currency: 'EUR' })] }))).toContain('warning:currency');
  });

  it('ảnh gán màu: báo màu chưa có ảnh và ảnh gán màu không đăng', () => {
    const checks = run({ images: [img(U1, 'color', 'Black'), img(U2, 'color', 'Sport Grey')] }, { color: ['Sport Grey'] });
    const msg = (id: string) => checks.find((c) => c.id === id)!.message;
    expect(msg('images')).toBe('Có 2 ảnh; chưa có ảnh cho Color White, Color Navy');
    expect(msg('images-assign')).toBe('1 ảnh gán cho giá trị không đăng (Sport Grey)');
  });

  it('không còn biến thể nào là lỗi, không báo trùng từ template', () => {
    const checks = run({}, { size: ['S', 'M', 'L', 'XL', '2XL', '3XL'] });
    expect(checks.filter((c) => c.level === 'error').map((c) => c.id)).toEqual(['variants-count']);
  });

  it('từ khoá cấm: chặn là lỗi, cảnh báo là cảnh báo; dò cả mô tả, tags và giá trị option', () => {
    const a = applyListing(shirt(), none, ctx);
    const content = renderListingContent(a.config, a.analysis, { title: 'Áo Hello Kitty', templateName: 'Áo thun', templateCode: 'TS' });
    const rule = (phrase: string, level: 'BLOCK' | 'WARN') => ({ id: phrase, phrase, normalized: normalizeKeyword(phrase), level, group: 'x' });
    const hits = findKeywordHits([rule('hello kitty', 'BLOCK'), rule('sport grey', 'WARN'), rule('t shirt', 'WARN')], keywordFields('Áo Hello Kitty', content, a.config, a.active));
    expect(hits.map((h) => `${h.level}:${h.phrase}@${h.field}`)).toEqual([
      'BLOCK:hello kitty@title',
      'BLOCK:hello kitty@description',
      'BLOCK:hello kitty@seoTitle',
      'BLOCK:hello kitty@seoDescription',
      'BLOCK:hello kitty@handle',
      // Mô tả mẫu liệt kê màu ("Màu: Black, White, Navy, Sport Grey")
      'WARN:sport grey@description',
      'WARN:t shirt@tags',
      'WARN:t shirt@productType',
      'WARN:sport grey@option.color',
    ]);
    const checks = localChecks({ title: 'Áo Hello Kitty', templateKind: 'Áo', otherKinds: [], applied: a, images: [img(U1)], keywordHits: hits, stores: [store()] });
    expect(checks.filter((c) => c.area === 'keywords').map((c) => c.level)).toEqual(['error', 'error', 'error', 'error', 'error', 'warning', 'warning', 'warning', 'warning']);
  });
});

describe('kho theo biến thể', () => {
  const S = 'Unisex Tee / Black / S';
  const M = 'Unisex Tee / Black / M';
  const own = (key: string, quantity: number | null) => ({ key, price: null, compareAtPrice: null, disabled: false, quantity });
  const track = (quantity: number | null, oversell = false) => ({ track: true, oversell, quantity });
  const q = (a: ReturnType<typeof applyListing>, key: string) => a.active.find((v) => v.key === key)!.quantity;
  const content = { descriptionHtml: '', seoTitle: '', seoDescription: '', handle: 'h' };
  const build = (a: ReturnType<typeof applyListing>, stock: { locationId: string; keys: Set<string> } | null) =>
    buildProductSetInput({ config: a.config, active: a.active, content, title: 't', handle: 'h', status: 'DRAFT', images: [], files: new Map(), stock });

  it('mặc định không theo dõi kho: không có số lượng, vẫn bán khi hết', () => {
    const a = applyListing(shirt(), none, ctx);
    expect(q(a, S)).toBeNull();
    const v = build(a, null).variants[0]!;
    expect(v.inventoryPolicy).toBe('CONTINUE');
    expect(v).not.toHaveProperty('inventoryQuantities');
  });

  it('ưu tiên: ô riêng của sản phẩm > số chung của sản phẩm > ô riêng của template > số chung của template', () => {
    const t = shirt();
    t.defaults.trackInventory = true;
    t.defaults.stockQuantity = 100;
    t.overrides = [{ key: S, disabled: false, price: null, compareAtPrice: null, weightGrams: null, sku: null, quantity: 7 }];
    const a = applyListing(t, none, ctx);
    expect([q(a, S), q(a, M)]).toEqual([7, 100]);
    const b = applyListing(t, { ...none, inventory: track(50), variants: [own(M, 0)] }, ctx);
    expect([q(b, S), q(b, M)]).toEqual([50, 0]);
    const c = applyListing(t, { ...none, inventory: track(null) }, ctx);
    expect([q(c, S), q(c, M)]).toEqual([7, 100]);
    expect(q(applyListing(t, { ...none, inventory: { track: false, oversell: false, quantity: null } }, ctx), S)).toBeNull();
  });

  it('chỉ ghi kho cho biến thể mới hoặc đổi số; DENY trừ khi cho bán quá', () => {
    const a = applyListing(shirt(), { ...none, inventory: track(50), variants: [own(S, 5)] }, ctx);
    const keys = stockToWrite(a.active, { ...stockMap(a.active), [S]: 9 });
    expect([...keys]).toEqual([S]);
    const out = build(a, { locationId: 'L', keys }).variants;
    expect(out[0]).toMatchObject({ inventoryPolicy: 'DENY', inventoryItem: { tracked: true }, inventoryQuantities: [{ locationId: 'L', name: 'available', quantity: 5 }] });
    expect(out.filter((v) => 'inventoryQuantities' in v)).toHaveLength(1);
    const o = applyListing(shirt(), { ...none, inventory: track(0, true) }, ctx);
    expect(build(o, null).variants[0]!.inventoryPolicy).toBe('CONTINUE');
  });

  it('kiểm tra: thiếu quyền kho thì chặn, kho 0 thì cảnh báo', () => {
    const a = applyListing(shirt(), { ...none, inventory: track(0) }, ctx);
    const base = { title: 'Áo', templateKind: 'Áo', otherKinds: [], applied: a, images: [], keywordHits: [] };
    const checks = localChecks({ ...base, stores: [store({ grantedScopes: ['write_inventory'] })] });
    expect(checks.find((c) => c.id === 'stock')!.level).toBe('warning');
    expect(checks.find((c) => c.id === 'store-stock-s1')).toMatchObject({ level: 'error', message: expect.stringContaining('read_locations') as string });
    expect(localChecks({ ...base, stores: [store({ grantedScopes: ['write_inventory', 'read_locations'] })] }).some((c) => c.id === 'store-stock-s1')).toBe(false);
  });

  it('collection riêng thay collection của template', () => {
    const t = shirt();
    t.defaults.collections = ['a'];
    expect(applyListing(t, { ...none, collections: null }, ctx).config.defaults.collections).toEqual(['a']);
    expect(applyListing(t, { ...none, collections: [] }, ctx).config.defaults.collections).toEqual([]);
    expect(applyListing(t, { ...none, collections: ['b', 'b'] }, ctx).config.defaults.collections).toEqual(['b']);
  });
});
