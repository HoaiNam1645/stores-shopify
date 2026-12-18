import { diffRules, ruleSchema, toConditionInput, toRule, type Rule } from './collection-rules.js';
import { titleQuery } from './shopify-collections.js';

const rule = (o: Partial<Rule>): Rule => ({ id: null, field: 'TAG', relation: 'TAGGED_WITH', values: ['dog'], valueMatch: null, ...o });

describe('Điều kiện collection', () => {
  it('đọc điều kiện từ Shopify; loại chưa hỗ trợ trả null', () => {
    expect(toRule({ id: 'a', __typename: 'CollectionSourceInclusionConditionProductTag', TAG_rel: 'TAGGED_WITH', TAG_match: 'ANY', TAG_values: ['dog'] })).toEqual(rule({ id: 'a', valueMatch: 'ANY' }));
    expect(toRule({ id: 'b', __typename: 'CollectionSourceInclusionConditionVariantPrice', PRICE_rel: 'LESS_THAN', PRICE_money: { amount: '20.0' } })).toMatchObject({ field: 'PRICE', values: ['20.0'] });
    expect(toRule({ id: 'c', __typename: 'CollectionSourceInclusionConditionVariantInventory', INVENTORY_rel: 'GREATER_THAN', INVENTORY_int: 0 })).toMatchObject({ values: ['0'] });
    expect(toRule({ id: 'd', __typename: 'CollectionSourceInclusionConditionProductCategory' })).toBeNull();
  });

  it('ghi đúng dạng input; phủ định nhiều giá trị phải đúng với mọi giá trị', () => {
    expect(toConditionInput(rule({ values: ['a', 'b'] }), 'USD')).toEqual({ productTag: { relation: 'TAGGED_WITH', values: ['a', 'b'], matchType: 'ANY' } });
    expect(toConditionInput(rule({ relation: 'NOT_TAGGED_WITH', values: ['a', 'b'] }), 'USD')).toEqual({ productTag: { relation: 'NOT_TAGGED_WITH', values: ['a', 'b'], matchType: 'ALL' } });
    expect(toConditionInput(rule({ field: 'PRICE', relation: 'LESS_THAN', values: ['19.99'] }), 'EUR')).toEqual({ variantPrice: { relation: 'LESS_THAN', value: { amount: '19.99', currencyCode: 'EUR' } } });
    expect(toConditionInput(rule({ field: 'COMPARE_AT_PRICE', relation: 'IS_SET', values: [] }), 'USD')).toEqual({ variantCompareAtPrice: { relation: 'IS_SET' } });
    expect(toConditionInput(rule({ field: 'INVENTORY', relation: 'GREATER_THAN', values: ['0'] }), 'USD')).toEqual({ variantInventory: { relation: 'GREATER_THAN', value: 0 } });
  });

  it('chỉ ghi phần thay đổi; không đổi thì null', () => {
    const cur = { match: 'ALL' as const, conditions: [rule({ id: '1', valueMatch: 'ANY' }), rule({ id: '2', field: 'PRICE', relation: 'LESS_THAN', values: ['20.0'] })] };
    expect(diffRules(cur, { match: 'ALL', conditions: [rule({ id: '1' }), rule({ id: '2', field: 'PRICE', relation: 'LESS_THAN', values: ['20'] })] }, 'USD')).toBeNull();
    expect(diffRules(cur, { match: 'ANY', conditions: [rule({ id: '1' }), rule({ id: '2', field: 'PRICE', relation: 'LESS_THAN', values: ['25'] })] }, 'USD')).toEqual({
      matchType: 'ANY',
      conditionsToDelete: ['2'],
      conditionsToCreate: [{ variantPrice: { relation: 'LESS_THAN', value: { amount: '25', currencyCode: 'USD' } } }],
    });
  });

  it('thêm điều kiện vào nguồn chọn tay: luôn gửi kiểu khớp dù trùng mặc định', () => {
    expect(diffRules({ match: 'ALL', conditions: [] }, { match: 'ALL', conditions: [rule({})] }, 'USD')).toMatchObject({ matchType: 'ALL', conditionsToDelete: [] });
  });

  it('chặn điều kiện sai: thiếu giá trị, sai phép so sánh, giá không phải số', () => {
    expect(ruleSchema.safeParse(rule({ values: [] })).success).toBe(false);
    expect(ruleSchema.safeParse(rule({ relation: 'LESS_THAN' })).success).toBe(false);
    expect(ruleSchema.safeParse(rule({ field: 'PRICE', relation: 'LESS_THAN', values: ['rẻ'] })).success).toBe(false);
    expect(ruleSchema.safeParse(rule({ field: 'COMPARE_AT_PRICE', relation: 'IS_SET', values: [] })).success).toBe(true);
  });

  it('tìm theo tên: bỏ ký tự cú pháp của Shopify', () => {
    expect(titleQuery('dog "bandana')).toBe('title:*dog* AND title:*bandana*');
    expect(titleQuery('status:active OR x')).toBe('title:*status* AND title:*active* AND title:*x*');
    expect(titleQuery(' :* ')).toBeNull();
  });
});
