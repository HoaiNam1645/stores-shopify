import { Injectable } from '@nestjs/common';
import { ShopifyCatalog } from '../listings/shopify-catalog.js';
import { CONDITION_FRAGMENT, conditionLabel, toRule, type RawCondition, type Rule } from './collection-rules.js';

export interface CollectionSummary {
  id: string;
  handle: string;
  title: string;
  productsCount: number | null;
  imageUrl: string | null;
  /** SMART: có điều kiện tự động; MANUAL: chỉ chọn tay. */
  kind: 'SMART' | 'MANUAL';
  conditionCount: number;
  /** Đang có trên Online Store; null = store không có kênh này. */
  published: boolean | null;
  updatedAt: string;
}

/** Một nguồn sản phẩm của collection (điều kiện + sản phẩm chọn tay). */
export interface SourceView {
  id: string;
  title: string;
  /** Nguồn dùng chung nhiều collection hoặc gộp collection con: không sửa ở đây. */
  editable: boolean;
  match: 'ALL' | 'ANY';
  rules: Rule[];
  /** Điều kiện hệ thống chưa sửa được, vẫn giữ nguyên trên store. */
  otherConditions: string[];
}

export interface CollectionDetail extends CollectionSummary {
  descriptionHtml: string;
  seoTitle: string;
  seoDescription: string;
  sortOrder: string;
  sources: SourceView[];
}

export interface CollectionProduct {
  id: string;
  title: string;
  status: string;
  imageUrl: string | null;
  totalInventory: number;
}

export interface Page<T> {
  items: T[];
  next: string | null;
}

interface RawSource {
  __typename: string;
  id: string;
  title: string;
  shareable?: boolean;
  targetType?: string;
  inclusion?: { matchType: 'ALL' | 'ANY' | null; conditions: RawCondition[] };
}

interface RawCollection {
  id: string;
  handle: string;
  title: string;
  updatedAt: string;
  productsCount: { count: number } | null;
  image: { url: string } | null;
  publishedOnPublication?: boolean;
  ruleSet: unknown;
  sources: RawSource[];
  descriptionHtml?: string;
  sortOrder?: string;
  seo?: { title: string | null; description: string | null };
}

export interface CollectionWrite {
  title?: string;
  handle?: string;
  redirectNewHandle?: boolean;
  descriptionHtml?: string;
  seo?: { title: string; description: string };
  sortOrder?: string;
  image?: { src: string; altText: string } | null;
  sources?: unknown[];
  sourcesToCreate?: unknown[];
  sourcesToUpdate?: unknown[];
}

interface RawProduct {
  id: string;
  title: string;
  status: string;
  totalInventory: number;
  featuredMedia: { preview: { image: { url: string } | null } | null } | null;
}

const PRODUCT = 'id title status totalInventory featuredMedia { preview { image { url(transform: { maxWidth: 96, maxHeight: 96 }) } } }';
const summaryFields = (pub: boolean, conditions: string) =>
  `id handle title updatedAt productsCount { count } image { url } ruleSet { appliedDisjunctively } ${pub ? 'publishedOnPublication(publicationId: $pub)' : ''}
   sources { __typename id title ... on CollectionConditionsSource { shareable targetType inclusion { matchType conditions { ${conditions} } } } }`;

/** Chữ người dùng gõ → truy vấn tìm kiếm Shopify; bỏ ký tự cú pháp để không chạy bộ lọc ngoài ý muốn. */
export function titleQuery(q: string): string | null {
  const words = q.replace(/["'\\:()*<>=-]+/g, ' ').split(/\s+/).filter((w) => w && !/^(AND|OR|NOT)$/.test(w));
  return words.length ? words.map((w) => `title:*${w}*`).join(' AND ') : null;
}

function toSummary(c: RawCollection): CollectionSummary {
  const conditionCount = c.sources.reduce((n, s) => n + (s.inclusion?.conditions.length ?? 0), 0);
  return {
    id: c.id,
    handle: c.handle,
    title: c.title,
    productsCount: c.productsCount?.count ?? null,
    imageUrl: c.image?.url ?? null,
    kind: conditionCount > 0 || c.ruleSet !== null ? 'SMART' : 'MANUAL',
    conditionCount,
    published: c.publishedOnPublication ?? null,
    updatedAt: c.updatedAt,
  };
}

const toProduct = (p: RawProduct): CollectionProduct => ({ id: p.id, title: p.title, status: p.status, imageUrl: p.featuredMedia?.preview?.image?.url ?? null, totalInventory: p.totalInventory });

/**
 * Lệnh Shopify cho màn Collections (API 2026-10).
 * collectionAddProducts và ruleSet đã cũ: sản phẩm và điều kiện nằm trong "sources" của collection.
 */
@Injectable()
export class ShopifyCollections {
  constructor(private readonly catalog: ShopifyCatalog) {}

  async list(domain: string, token: string, opts: { q: string; after: string | null; first: number }): Promise<Page<CollectionSummary>> {
    const pub = await this.catalog.onlineStorePublication(domain, token);
    const query = titleQuery(opts.q);
    const d = await this.catalog.q<{ collections: { nodes: RawCollection[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } }>(
      domain,
      token,
      `query($first: Int!, $after: String, $q: String${pub ? ', $pub: ID!' : ''}) { collections(first: $first, after: $after, query: $q, sortKey: ${query ? 'TITLE' : 'UPDATED_AT'}${query ? '' : ', reverse: true'}) {
        nodes { ${summaryFields(!!pub, 'id')} } pageInfo { hasNextPage endCursor } } }`,
      { first: opts.first, after: opts.after, q: query, ...(pub ? { pub } : {}) },
    );
    return { items: d.collections.nodes.map(toSummary), next: d.collections.pageInfo.hasNextPage ? d.collections.pageInfo.endCursor : null };
  }

  async detail(domain: string, token: string, id: string): Promise<CollectionDetail | null> {
    const pub = await this.catalog.onlineStorePublication(domain, token);
    const d = await this.catalog.q<{ collection: RawCollection | null }>(
      domain,
      token,
      `query($id: ID!${pub ? ', $pub: ID!' : ''}) { collection(id: $id) { ${summaryFields(!!pub, CONDITION_FRAGMENT)} descriptionHtml sortOrder seo { title description } } }`,
      { id, ...(pub ? { pub } : {}) },
    );
    const c = d.collection;
    if (!c) return null;
    return {
      ...toSummary(c),
      descriptionHtml: c.descriptionHtml ?? '',
      seoTitle: c.seo?.title ?? '',
      seoDescription: c.seo?.description ?? '',
      sortOrder: c.sortOrder ?? 'BEST_SELLING',
      sources: c.sources.map((s) => {
        const parsed = (s.inclusion?.conditions ?? []).map((x) => ({ x, rule: toRule(x) }));
        return {
          id: s.id,
          title: s.title,
          editable: s.__typename === 'CollectionConditionsSource' && !s.shareable && s.targetType === 'PRODUCTS',
          match: s.inclusion?.matchType ?? 'ALL',
          rules: parsed.flatMap((p) => (p.rule ? [p.rule] : [])),
          otherConditions: parsed.filter((p) => !p.rule).map((p) => conditionLabel(p.x)),
        };
      }),
    };
  }

  async products(domain: string, token: string, id: string, after: string | null): Promise<Page<CollectionProduct>> {
    const d = await this.catalog.q<{ collection: { products: { nodes: RawProduct[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } | null }>(
      domain,
      token,
      `query($id: ID!, $after: String) { collection(id: $id) { products(first: 50, after: $after, sortKey: COLLECTION_DEFAULT) { nodes { ${PRODUCT} } pageInfo { hasNextPage endCursor } } } }`,
      { id, after },
    );
    const p = d.collection?.products;
    return { items: (p?.nodes ?? []).map(toProduct), next: p?.pageInfo.hasNextPage ? p.pageInfo.endCursor : null };
  }

  async searchProducts(domain: string, token: string, q: string): Promise<CollectionProduct[]> {
    const d = await this.catalog.q<{ products: { nodes: RawProduct[] } }>(
      domain,
      token,
      `query($q: String) { products(first: 30, query: $q, sortKey: UPDATED_AT, reverse: true) { nodes { ${PRODUCT} } } }`,
      { q: titleQuery(q) },
    );
    return d.products.nodes.map(toProduct);
  }

  /** Trong các sản phẩm đã cho: cái nào đang được chọn tay, cái nào đang bị loại trừ, theo từng nguồn sửa được. */
  async selections(domain: string, token: string, sources: SourceView[], productIds: string[]): Promise<Map<string, { picked: string[]; excluded: string[] }>> {
    const out = new Map<string, { picked: string[]; excluded: string[] }>();
    for (const s of sources.filter((x) => x.editable)) {
      out.set(s.id, { picked: await this.selected(domain, token, s.id, 'inclusion', productIds), excluded: await this.selected(domain, token, s.id, 'exclusion', productIds) });
    }
    return out;
  }

  private async selected(domain: string, token: string, sourceId: string, part: 'inclusion' | 'exclusion', productIds: string[]): Promise<string[]> {
    const want = new Set(productIds);
    const hit = new Set<string>();
    let after: string | null = null;
    do {
      const r: { node: Partial<Record<typeof part, { selections: { nodes: { product: { id: string } }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } | null>> | null } = await this.catalog.q(
        domain,
        token,
        `query($id: ID!, $after: String) { node(id: $id) { ... on CollectionConditionsSource { ${part} { selections(first: 250, after: $after) { nodes { product { id } } pageInfo { hasNextPage endCursor } } } } } }`,
        { id: sourceId, after },
      );
      const sel = r.node?.[part]?.selections;
      for (const n of sel?.nodes ?? []) if (want.has(n.product.id)) hit.add(n.product.id);
      after = sel?.pageInfo.hasNextPage && hit.size < want.size ? sel.pageInfo.endCursor : null;
    } while (after);
    return [...hit];
  }

  /** Sản phẩm nào đang thực sự nằm trong collection (chọn tay hoặc khớp điều kiện). */
  async contains(domain: string, token: string, id: string, productIds: string[]): Promise<Set<string>> {
    const out = new Set<string>();
    for (let i = 0; i < productIds.length; i += 50) {
      const chunk = productIds.slice(i, i + 50);
      const d = await this.catalog.q<{ collection: Record<string, boolean> | null }>(
        domain,
        token,
        `query($id: ID!, ${chunk.map((_, j) => `$p${j}: ID!`).join(', ')}) { collection(id: $id) { ${chunk.map((_, j) => `p${j}: hasProduct(id: $p${j})`).join(' ')} } }`,
        { id, ...Object.fromEntries(chunk.map((p, j) => [`p${j}`, p])) },
      );
      chunk.forEach((p, j) => d.collection?.[`p${j}`] && out.add(p));
    }
    return out;
  }

  async create(domain: string, token: string, input: CollectionWrite): Promise<string> {
    const d = await this.catalog.q<{ collectionCreate: { collection: { id: string } | null; userErrors: { message: string; field: string[] | null }[] } }>(
      domain,
      token,
      'mutation($c: CollectionCreateInput!) { collectionCreate(collection: $c) { collection { id } userErrors { field message } } }',
      { c: input },
      { once: true },
    );
    this.catalog.userErrors(d.collectionCreate.userErrors);
    return d.collectionCreate.collection!.id;
  }

  async update(domain: string, token: string, id: string, input: CollectionWrite): Promise<void> {
    const d = await this.catalog.q<{ collectionUpdate: { userErrors: { message: string; field: string[] | null }[] } }>(
      domain,
      token,
      'mutation($c: CollectionUpdateInput!) { collectionUpdate(collection: $c) { collection { id } userErrors { field message } } }',
      { c: { ...input, id } },
      // Tạo nguồn hoặc điều kiện mới: gửi hai lần sẽ ra hai cái.
      { once: !!input.sourcesToCreate || !!input.sourcesToUpdate },
    );
    this.catalog.userErrors(d.collectionUpdate.userErrors);
  }

  async remove(domain: string, token: string, id: string): Promise<void> {
    const d = await this.catalog.q<{ collectionDelete: { userErrors: { message: string }[] } }>(
      domain,
      token,
      'mutation($i: CollectionDeleteInput!) { collectionDelete(input: $i) { deletedCollectionId userErrors { field message } } }',
      { i: { id } },
    );
    this.catalog.userErrors(d.collectionDelete.userErrors);
  }

  /** Bật/tắt trên Online Store. false = store không có kênh Online Store. */
  async setPublished(domain: string, token: string, id: string, on: boolean): Promise<boolean> {
    const publicationId = await this.catalog.onlineStorePublication(domain, token);
    if (!publicationId) return false;
    if (on) {
      await this.catalog.publish(domain, token, id, publicationId);
      return true;
    }
    const d = await this.catalog.q<{ publishableUnpublish: { userErrors: { message: string }[] } }>(
      domain,
      token,
      'mutation($id: ID!, $p: [PublicationInput!]!) { publishableUnpublish(id: $id, input: $p) { userErrors { field message } } }',
      { id, p: [{ publicationId }] },
    );
    this.catalog.userErrors(d.publishableUnpublish.userErrors);
    return true;
  }
}
