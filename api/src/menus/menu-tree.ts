import { createHash } from 'node:crypto';
import { z } from 'zod';

export const MENU_ITEM_TYPES = ['FRONTPAGE', 'COLLECTION', 'COLLECTIONS', 'PRODUCT', 'CATALOG', 'PAGE', 'BLOG', 'ARTICLE', 'SEARCH', 'SHOP_POLICY', 'HTTP', 'METAOBJECT', 'CUSTOMER_ACCOUNT_PAGE'] as const;
export type MenuItemType = (typeof MENU_ITEM_TYPES)[number];

/** Giới hạn của Shopify (lỗi NESTING_TOO_DEEP). */
export const MAX_DEPTH = 3;
const MAX_ITEMS = 1000;

/** Loại không cần chọn gì thêm: đường dẫn cố định. */
const FIXED_URL: Partial<Record<MenuItemType, string>> = { FRONTPAGE: '/', COLLECTIONS: '/collections', CATALOG: '/collections/all', SEARCH: '/search' };
const RESOURCE_GID: Partial<Record<MenuItemType, { re: RegExp; what: string }>> = {
  COLLECTION: { re: /^gid:\/\/shopify\/Collection\/\d+$/, what: 'collection' },
  PRODUCT: { re: /^gid:\/\/shopify\/Product\/\d+$/, what: 'sản phẩm' },
};
/** Loại đổi đích được trong hệ thống; loại khác chỉ đổi tên và di chuyển. */
const editable = (type: MenuItemType) => type === 'HTTP' || !!FIXED_URL[type] || !!RESOURCE_GID[type];

export interface MenuItem {
  id: string;
  title: string;
  type: MenuItemType;
  url: string | null;
  resourceId: string | null;
  tags: string[];
  items: MenuItem[];
}

export interface Menu {
  id: string;
  handle: string;
  title: string;
  isDefault: boolean;
  items: MenuItem[];
}

/** Mục gửi lên Shopify: mục cũ kèm id, mục mới thì không. */
export interface MenuItemWrite {
  id?: string;
  title: string;
  type: MenuItemType;
  url?: string | null;
  resourceId?: string | null;
  tags?: string[];
  items: MenuItemWrite[];
}

const itemFields = {
  id: z.string().regex(/^gid:\/\/shopify\/MenuItem\/\d+$/, 'Mã mục không hợp lệ').nullish(),
  title: z.string().trim().min(1, 'Nhập tên mục').max(255, 'Tên mục tối đa 255 ký tự'),
  type: z.enum(MENU_ITEM_TYPES, { message: 'Loại mục không hợp lệ' }),
  url: z.string().trim().max(2048, 'Link quá dài').nullish(),
  resourceId: z.string().max(255).nullish(),
};
// Viết rõ từng cấp thay vì đệ quy: quá 3 cấp là báo lỗi ngay, không phải đi hết cây.
const level3 = z.object({ ...itemFields, items: z.array(z.unknown()).max(0, `Menu chỉ được tối đa ${MAX_DEPTH} cấp`).default([]) });
const level2 = z.object({ ...itemFields, items: z.array(level3).default([]) });
const level1 = z.object({ ...itemFields, items: z.array(level2).default([]) });

export const menuItemsSchema = z.array(level1).refine((items) => countItems(items) <= MAX_ITEMS, `Menu tối đa ${MAX_ITEMS} mục`);

export interface MenuItemInput {
  id?: string | null;
  title: string;
  type: MenuItemType;
  url?: string | null;
  resourceId?: string | null;
  items: unknown[];
}

export function countItems(items: { items: unknown[] }[]): number {
  return items.reduce((n, i) => n + 1 + countItems(i.items as { items: unknown[] }[]), 0);
}

export function flatten(items: MenuItem[]): MenuItem[] {
  return items.flatMap((i) => [i, ...flatten(i.items)]);
}

/** https://… hoặc đường dẫn trong store. "//host" và "/\host" bị trình duyệt hiểu là trang ngoài nên không nhận. */
export function isSafeUrl(url: string): boolean {
  // oxlint-disable-next-line no-control-regex -- trình duyệt bỏ qua ký tự điều khiển trong link
  if (/[\s\u0000-\u001f]/.test(url)) return false;
  if (url.startsWith('/')) return !/^\/[/\\]/.test(url);
  return /^https:\/\/[^/\\?#]+/i.test(url) && URL.canParse(url);
}

/** Dấu vân tay của menu: đổi bất cứ thứ gì trên Shopify là khác. */
export function menuHash(m: Pick<Menu, 'title' | 'handle' | 'items'>): string {
  const pack = (items: MenuItem[]): unknown[] => items.map((i) => [i.id, i.title, i.type, i.url, i.resourceId, i.tags, pack(i.items)]);
  return createHash('sha256').update(JSON.stringify([m.title, m.handle, pack(m.items)])).digest('hex');
}

export interface MenuDiff {
  added: number;
  changed: number;
  removed: number;
}

/**
 * Ghép cây người dùng gửi với menu đang có trên Shopify.
 * Mục không đổi đích giữ nguyên type, url, resourceId, tags đọc từ Shopify, kể cả loại giao diện chưa hỗ trợ
 * và link cũ không qua được kiểm tra dưới đây (như "#"). Chỉ kiểm tra đích của mục mới hoặc vừa đổi đích.
 */
export function buildItems(input: MenuItemInput[], live: MenuItem[]): { items: MenuItemWrite[]; diff: MenuDiff; errors: string[] } {
  const known = new Map(flatten(live).map((i) => [i.id, i]));
  const seen = new Set<string>();
  const errors: string[] = [];
  const diff: MenuDiff = { added: 0, changed: 0, removed: 0 };

  const build = (i: MenuItemInput): MenuItemWrite => {
    const items = () => (i.items as MenuItemInput[]).map(build);
    const cur = i.id ? known.get(i.id) : undefined;
    if (i.id && (!cur || seen.has(i.id))) errors.push(`Mục “${i.title}” ${cur ? 'bị lặp trong menu' : 'không thuộc menu này'}`);
    if (i.id) seen.add(i.id);
    if (cur && (!editable(cur.type) || sameTarget(i, cur))) {
      if (cur.title !== i.title) diff.changed++;
      return { id: cur.id, title: i.title, type: cur.type, url: cur.url, resourceId: cur.resourceId, tags: cur.tags, items: items() };
    }
    if (cur) diff.changed++;
    else diff.added++;
    return { ...(cur ? { id: cur.id, tags: [] } : {}), title: i.title, type: i.type, ...target(i, errors), items: items() };
  };

  const items = input.map(build);
  diff.removed = [...known.keys()].filter((id) => !seen.has(id)).length;
  return { items, diff, errors };
}

function sameTarget(a: MenuItemInput, b: MenuItem): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'HTTP') return (a.url ?? '') === (b.url ?? '').trim();
  return RESOURCE_GID[a.type] ? (a.resourceId ?? null) === b.resourceId : true;
}

function target(i: MenuItemInput, errors: string[]): Pick<MenuItemWrite, 'url' | 'resourceId'> {
  const fixed = FIXED_URL[i.type];
  if (fixed) return { url: fixed, resourceId: null };
  const res = RESOURCE_GID[i.type];
  if (res) {
    if (!i.resourceId || !res.re.test(i.resourceId)) errors.push(`Mục “${i.title}”: chọn ${res.what}`);
    return { resourceId: i.resourceId ?? null, url: i.url && isSafeUrl(i.url) ? i.url : null };
  }
  if (i.type === 'HTTP') {
    if (!i.url || !isSafeUrl(i.url)) errors.push(`Mục “${i.title}”: link phải là https://… hoặc đường dẫn bắt đầu bằng /`);
    return { url: i.url ?? null, resourceId: null };
  }
  errors.push(`Mục “${i.title}”: chưa hỗ trợ thêm loại ${i.type}, hãy thêm trên Shopify`);
  return {};
}
