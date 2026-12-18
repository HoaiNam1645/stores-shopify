import { Injectable } from '@nestjs/common';
import { ShopifyCatalog } from '../listings/shopify-catalog.js';
import type { Menu, MenuItemWrite } from './menu-tree.js';

export interface MenuSummary {
  id: string;
  handle: string;
  title: string;
  isDefault: boolean;
  /** Tên các mục ngoài cùng. */
  topItems: string[];
}

export interface CollectionStatus {
  title: string;
  productsCount: number | null;
  /** null = store không có kênh Online Store. */
  published: boolean | null;
}

type UserErrors = { code?: string | null; field: string[] | null; message: string }[];

const ITEM = 'id title type url resourceId tags';
const MENU = `id handle title isDefault items { ${ITEM} items { ${ITEM} items { ${ITEM} } } }`;
/** Mục cấp 3 không có con (Shopify giới hạn 3 cấp). */
type RawItem = Omit<Menu['items'][number], 'items'> & { items?: RawItem[] };
const toItem = (i: RawItem): Menu['items'][number] => ({ ...i, items: (i.items ?? []).map(toItem) });

/** Lệnh Shopify cho màn Menu (API 2026-10, scope read/write_online_store_navigation). */
@Injectable()
export class ShopifyMenus {
  constructor(private readonly catalog: ShopifyCatalog) {}

  async list(domain: string, token: string): Promise<MenuSummary[]> {
    const out: MenuSummary[] = [];
    let after: string | null = null;
    do {
      const d: { menus: { nodes: (Omit<MenuSummary, 'topItems'> & { items: { title: string }[] })[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } = await this.catalog.q(
        domain,
        token,
        'query($after: String) { menus(first: 50, after: $after, sortKey: TITLE) { nodes { id handle title isDefault items { title } } pageInfo { hasNextPage endCursor } } }',
        { after },
      );
      out.push(...d.menus.nodes.map(({ items, ...m }) => ({ ...m, topItems: items.map((i) => i.title) })));
      after = d.menus.pageInfo.hasNextPage ? d.menus.pageInfo.endCursor : null;
    } while (after);
    return out;
  }

  async detail(domain: string, token: string, id: string): Promise<Menu | null> {
    const d = await this.catalog.q<{ menu: (Omit<Menu, 'items'> & { items: RawItem[] }) | null }>(domain, token, `query($id: ID!) { menu(id: $id) { ${MENU} } }`, { id });
    return d.menu && { ...d.menu, items: d.menu.items.map(toItem) };
  }

  /** Tình trạng collection để cảnh báo; null = đã bị xoá. */
  async collections(domain: string, token: string, ids: string[]): Promise<Record<string, CollectionStatus | null>> {
    const out: Record<string, CollectionStatus | null> = {};
    if (!ids.length) return out;
    const pub = await this.catalog.onlineStorePublication(domain, token);
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      const d = await this.catalog.q<{ nodes: ({ title: string; productsCount: { count: number } | null; publishedOnPublication?: boolean } | null)[] }>(
        domain,
        token,
        `query($ids: [ID!]!${pub ? ', $pub: ID!' : ''}) { nodes(ids: $ids) { ... on Collection { title productsCount { count } ${pub ? 'publishedOnPublication(publicationId: $pub)' : ''} } } }`,
        { ids: chunk, ...(pub ? { pub } : {}) },
      );
      chunk.forEach((id, j) => {
        const c = d.nodes[j];
        out[id] = c ? { title: c.title, productsCount: c.productsCount?.count ?? null, published: c.publishedOnPublication ?? null } : null;
      });
    }
    return out;
  }

  // Ghi với once: mục mới không có id, gửi lại sau khi mất mạng sẽ ra hai lần.

  async create(domain: string, token: string, input: { title: string; handle: string; items: MenuItemWrite[] }): Promise<string> {
    const d = await this.catalog.q<{ menuCreate: { menu: { id: string } | null; userErrors: UserErrors } }>(
      domain,
      token,
      'mutation($title: String!, $handle: String!, $items: [MenuItemCreateInput!]!) { menuCreate(title: $title, handle: $handle, items: $items) { menu { id } userErrors { code field message } } }',
      input,
      { once: true },
    );
    this.catalog.userErrors(d.menuCreate.userErrors);
    return d.menuCreate.menu!.id;
  }

  /** items là toàn bộ cây: mục cũ không có trong đó sẽ bị Shopify xoá. */
  async update(domain: string, token: string, id: string, input: { title: string; handle?: string; items: MenuItemWrite[] }): Promise<void> {
    const d = await this.catalog.q<{ menuUpdate: { userErrors: UserErrors } }>(
      domain,
      token,
      `mutation($id: ID!, $title: String!, $items: [MenuItemUpdateInput!]!${input.handle ? ', $handle: String' : ''}) { menuUpdate(id: $id, title: $title, items: $items${input.handle ? ', handle: $handle' : ''}) { menu { id } userErrors { code field message } } }`,
      { id, ...input },
      { once: true },
    );
    this.catalog.userErrors(d.menuUpdate.userErrors);
  }

  async remove(domain: string, token: string, id: string): Promise<void> {
    const d = await this.catalog.q<{ menuDelete: { userErrors: UserErrors } }>(
      domain,
      token,
      'mutation($id: ID!) { menuDelete(id: $id) { deletedMenuId userErrors { code field message } } }',
      { id },
      { once: true },
    );
    this.catalog.userErrors(d.menuDelete.userErrors);
  }
}
