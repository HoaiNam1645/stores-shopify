import { buildItems, isSafeUrl, menuHash, menuItemsSchema, type MenuItem } from './menu-tree.js';

const I = (n: number, over: Partial<MenuItem> = {}): MenuItem => ({ id: `gid://shopify/MenuItem/${n}`, title: `M${n}`, type: 'HTTP', url: `/m${n}`, resourceId: null, tags: [], items: [], ...over });

describe('menu-tree', () => {
  it('link: chỉ nhận https:// hoặc đường dẫn trong store', () => {
    for (const ok of ['/', '/pages/about', '/collections/a?x=1#b', 'https://a.com/x']) expect(isSafeUrl(ok), ok).toBe(true);
    for (const bad of ['', '#', 'javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'http://a.com', 'data:text/html,x', '//evil.com', '/\\evil.com', '/\t/evil.com', 'https://', 'https:///x', 'abc']) expect(isSafeUrl(bad), bad).toBe(false);
  });

  it('schema: tối đa 3 cấp, tên không trống', () => {
    const nest = (n: number): unknown => ({ title: 'a', type: 'CATALOG', items: n > 1 ? [nest(n - 1)] : [] });
    expect(menuItemsSchema.safeParse([nest(3)]).success).toBe(true);
    expect(menuItemsSchema.safeParse([nest(4)]).error?.issues[0]?.message).toBe('Menu chỉ được tối đa 3 cấp');
    expect(menuItemsSchema.safeParse([{ title: '  ', type: 'CATALOG' }]).success).toBe(false);
  });

  it('giữ nguyên loại lạ, tags và link cũ như "#" dù client gửi thiếu hoặc sai', () => {
    const live = [I(1, { type: 'PAGE', resourceId: 'gid://shopify/Page/9', url: '/pages/a', tags: ['t'] }), I(2, { url: '#' }), I(3, { type: 'COLLECTION', resourceId: null, url: '/collections/x', tags: ['red'] })];
    const r = buildItems([{ id: live[0]!.id, title: 'Đổi tên', type: 'HTTP', url: 'javascript:x', items: [] }, { id: live[1]!.id, title: 'M2', type: 'HTTP', url: '#', items: [] }, { id: live[2]!.id, title: 'M3', type: 'COLLECTION', items: [] }], live);
    expect(r.errors).toEqual([]);
    expect(r.items).toEqual([{ ...live[0], title: 'Đổi tên' }, live[1], live[2]]);
    expect(r.diff).toEqual({ added: 0, changed: 1, removed: 0 });
  });

  it('mục mới hoặc đổi đích thì kiểm tra đích; đổi đích bỏ tags cũ', () => {
    const live = [I(1, { type: 'COLLECTION', resourceId: 'gid://shopify/Collection/1', url: '/collections/a', tags: ['red'] }), I(2)];
    const r = buildItems([{ id: live[0]!.id, title: 'M1', type: 'COLLECTION', resourceId: 'gid://shopify/Collection/2', items: [{ title: 'Tất cả', type: 'CATALOG', items: [] }] }], live);
    expect(r).toMatchObject({ errors: [], diff: { added: 1, changed: 1, removed: 1 }, items: [{ tags: [], resourceId: 'gid://shopify/Collection/2', items: [{ type: 'CATALOG', url: '/collections/all' }] }] });
    expect(r.items[0]!.items[0]).not.toHaveProperty('id');
    const bad = buildItems([{ title: 'a', type: 'COLLECTION', items: [] }, { title: 'b', type: 'PRODUCT', resourceId: 'gid://shopify/Collection/1', items: [] }, { title: 'c', type: 'HTTP', url: 'javascript:1', items: [] }, { title: 'd', type: 'PAGE', items: [] }], []);
    expect(bad.errors).toHaveLength(4);
  });

  it('id lạ hoặc lặp bị từ chối', () => {
    const same = { id: I(1).id, title: 'a', type: 'HTTP' as const, url: '/m1', items: [] };
    expect(buildItems([same, same], [I(1)]).errors).toHaveLength(1);
    expect(buildItems([same], []).errors).toHaveLength(1);
  });

  it('hash đổi khi đổi tên, handle, thứ tự hoặc mục con', () => {
    const base = { title: 'a', handle: 'b', items: [I(1), I(2)] };
    const hashes = [base, { ...base, title: 'x' }, { ...base, handle: 'x' }, { ...base, items: [I(2), I(1)] }, { ...base, items: [I(1, { items: [I(2)] })] }, { ...base, items: [I(1), I(2, { tags: ['x'] })] }].map(menuHash);
    expect(new Set(hashes).size).toBe(6);
    expect(menuHash(structuredClone(base))).toBe(hashes[0]);
  });
});
