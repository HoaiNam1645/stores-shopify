import { ShopifyUserError } from '../src/listings/shopify-catalog.js';
import type { Menu, MenuItem, MenuItemWrite } from '../src/menus/menu-tree.js';
import type { CollectionStatus } from '../src/menus/shopify-menus.js';
import { ShopifyRequestError } from '../src/stores/shopify.client.js';
import type { FakeCollections } from './fake-collections.js';

type SeedItem = Partial<Omit<MenuItem, 'items'>> & { title: string; items?: SeedItem[] };

/** Menu giả: như Shopify, menuUpdate thay cả cây; mục có id giữ id, không có id thì tạo mới. */
export class FakeMenus {
  rows = new Map<string, Menu>();
  writes: { op: string; id?: string; input?: { title: string; handle?: string; items: MenuItemWrite[] } }[] = [];
  /** Ghi xong nhưng đọc lại lỗi. */
  failReadAfterWrite = false;
  failWrite: Error | null = null;
  failRead: Error | null = null;
  private seq = 100;

  constructor(private readonly source: FakeCollections) {}

  reset() {
    this.rows.clear();
    this.writes = [];
    this.failReadAfterWrite = false;
    this.failWrite = null;
    this.failRead = null;
  }

  seed(title: string, items: SeedItem[] = [], over: Partial<Omit<Menu, 'items'>> = {}): string {
    const id = `gid://shopify/Menu/${++this.seq}`;
    const make = (i: SeedItem): MenuItem => ({ id: `gid://shopify/MenuItem/${++this.seq}`, type: 'HTTP', url: '/x', resourceId: null, tags: [], ...i, items: (i.items ?? []).map(make) });
    this.rows.set(id, { id, title, handle: title.toLowerCase().replace(/ /g, '-'), isDefault: false, ...over, items: items.map(make) });
    return id;
  }

  private check() {
    if (this.failRead) throw this.failRead;
    if (this.failReadAfterWrite && this.writes.length) throw new ShopifyRequestError('Shopify trả lỗi 503', true);
  }

  async list() {
    this.check();
    return [...this.rows.values()].map(({ items, ...m }) => ({ ...m, topItems: items.map((i) => i.title) }));
  }
  async detail(_d: string, _t: string, id: string) {
    this.check();
    return structuredClone(this.rows.get(id) ?? null);
  }
  async collections(_d: string, _t: string, ids: string[]): Promise<Record<string, CollectionStatus | null>> {
    const all = (await this.source.list('', '', { q: '' })).items;
    return Object.fromEntries(
      ids.map((id) => {
        const c = all.find((x) => x.id === id);
        return [id, c ? { title: c.title, productsCount: c.productsCount, published: c.published } : null];
      }),
    );
  }
  async create(_d: string, _t: string, input: { title: string; handle: string; items: MenuItemWrite[] }) {
    if (this.failWrite) throw this.failWrite;
    if ([...this.rows.values()].some((m) => m.handle === input.handle)) throw new ShopifyUserError('Handle has already been taken');
    const id = this.seed(input.title, [], { handle: input.handle });
    this.writes.push({ op: 'create', id, input });
    this.rows.get(id)!.items = this.apply(input.items);
    return id;
  }
  async update(_d: string, _t: string, id: string, input: { title: string; handle?: string; items: MenuItemWrite[] }) {
    if (this.failWrite) throw this.failWrite;
    this.writes.push({ op: 'update', id, input });
    const m = this.rows.get(id)!;
    this.rows.set(id, { ...m, title: input.title, handle: input.handle ?? m.handle, items: this.apply(input.items) });
  }
  private apply(items: MenuItemWrite[]): MenuItem[] {
    return items.map((i) => ({ id: i.id ?? `gid://shopify/MenuItem/${++this.seq}`, title: i.title, type: i.type, url: i.url ?? null, resourceId: i.resourceId ?? null, tags: i.tags ?? [], items: this.apply(i.items) }));
  }
  async remove(_d: string, _t: string, id: string) {
    this.writes.push({ op: 'remove', id });
    this.rows.delete(id);
  }
}
