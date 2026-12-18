import { ShopifyUserError } from '../src/listings/shopify-catalog.js';
import { ShopifyRequestError } from '../src/stores/shopify.client.js';
import type { CollectionDetail, CollectionProduct, CollectionWrite, SourceView } from '../src/collections/shopify-collections.js';

/** matches: sản phẩm khớp điều kiện (Shopify tự xếp vào); excluded: sản phẩm bị loại trừ. */
type FakeSource = SourceView & { picked: string[]; matches?: string[]; excluded?: string[] };

interface Stored extends Omit<CollectionDetail, 'sources' | 'kind' | 'conditionCount' | 'productsCount'> {
  sources: FakeSource[];
}

interface Inclusion {
  matchType?: 'ALL' | 'ANY';
  conditions?: Record<string, { relation: string; values?: string[] }>[];
  selections?: { productId: string }[];
  conditionsToCreate?: Inclusion['conditions'];
  conditionsToDelete?: string[];
  selectionsToAdd?: { productId: string }[];
  selectionsToRemove?: { productId: string }[];
}

/** Collection giả: giữ nguồn (điều kiện + sản phẩm chọn tay) như Shopify 2026-10. Điều kiện giả chỉ hiểu tag. */
export class FakeCollections {
  rows = new Map<string, Stored>();
  writes: { op: string; input?: CollectionWrite }[] = [];
  failPublish = false;
  /** Tạo xong nhưng đọc lại lỗi. */
  failDetail = false;
  failCreate: Error | null = null;
  private seq = 100;

  reset() {
    this.rows.clear();
    this.writes = [];
    this.failPublish = false;
    this.failDetail = false;
    this.failCreate = null;
  }

  seed(title: string, over: Partial<Stored> = {}): string {
    const id = over.id ?? `gid://shopify/Collection/${++this.seq}`;
    this.rows.set(id, { id, title, handle: title.toLowerCase().replace(/ /g, '-'), imageUrl: null, published: false, updatedAt: '2026-12-01T00:00:00Z', descriptionHtml: '', seoTitle: '', seoDescription: '', sortOrder: 'BEST_SELLING', sources: [], ...over });
    return id;
  }

  source(over: Partial<FakeSource> = {}): FakeSource {
    return { id: `gid://shopify/CollectionConditionsSource/${++this.seq}`, title: 'Products', editable: true, match: 'ALL' as const, rules: [], otherConditions: [], picked: [], ...over };
  }

  private rules(list: Inclusion['conditions'] = []) {
    return list.map((c) => ({ id: `gid://shopify/Condition/${++this.seq}`, field: 'TAG' as const, relation: Object.values(c)[0]!.relation, values: Object.values(c)[0]!.values ?? [], valueMatch: 'ANY' as const }));
  }

  private view(c: Stored): CollectionDetail {
    const n = c.sources.reduce((s, x) => s + x.rules.length + x.otherConditions.length, 0);
    return { ...structuredClone(c), kind: n ? 'SMART' : 'MANUAL', conditionCount: n, productsCount: c.sources.reduce((s, x) => s + x.picked.length, 0) };
  }

  async list(_d: string, _t: string, o: { q: string }) {
    return { items: [...this.rows.values()].filter((c) => c.title.toLowerCase().includes(o.q.toLowerCase())).map((c) => this.view(c)), next: null };
  }
  async detail(_d: string, _t: string, id: string) {
    if (this.failDetail) throw new ShopifyRequestError('Shopify trả lỗi 503', true);
    const c = this.rows.get(id);
    return c ? this.view(c) : null;
  }
  async products(_d: string, _t: string, id: string) {
    const c = this.rows.get(id);
    const ids = c ? this.inside(c) : [];
    return { items: ids.map((x) => this.product(x)), next: null };
  }
  async searchProducts() {
    return [this.product('gid://shopify/Product/1')];
  }
  private product(id: string): CollectionProduct {
    return { id, title: `Sản phẩm ${id.split('/').pop()}`, status: 'ACTIVE', imageUrl: null, totalInventory: 5 };
  }
  async selections(_d: string, _t: string, sources: SourceView[], ids: string[]) {
    const all = [...this.rows.values()].flatMap((c) => c.sources);
    return new Map(
      sources.filter((s) => s.editable).map((s) => {
        const src = all.find((x) => x.id === s.id)!;
        return [s.id, { picked: src.picked.filter((p) => ids.includes(p)), excluded: (src.excluded ?? []).filter((p) => ids.includes(p)) }] as const;
      }),
    );
  }
  private inside(c: Stored) {
    return [...new Set(c.sources.flatMap((s) => [...s.picked, ...(s.matches ?? [])].filter((p) => !s.excluded?.includes(p))))];
  }
  async contains(_d: string, _t: string, id: string, ids: string[]) {
    const c = this.rows.get(id);
    return new Set(c ? this.inside(c).filter((p) => ids.includes(p)) : []);
  }
  async create(_d: string, _t: string, input: CollectionWrite) {
    if (this.failCreate) throw this.failCreate;
    this.writes.push({ op: 'create', input });
    const id = this.seed(input.title!);
    this.apply(id, input);
    return id;
  }
  async update(_d: string, _t: string, id: string, input: CollectionWrite) {
    this.writes.push({ op: 'update', input });
    this.apply(id, input);
  }
  private apply(id: string, input: CollectionWrite) {
    const c = this.rows.get(id)!;
    if (input.handle && [...this.rows.values()].some((x) => x.id !== id && x.handle === input.handle)) throw new ShopifyUserError('Handle has already been taken');
    for (const k of ['title', 'handle', 'descriptionHtml', 'sortOrder'] as const) if (input[k] !== undefined) c[k] = input[k];
    if (input.seo) Object.assign(c, { seoTitle: input.seo.title, seoDescription: input.seo.description });
    if (input.image !== undefined) c.imageUrl = input.image?.src ?? null;
    for (const s of [...(input.sources ?? []), ...(input.sourcesToCreate ?? [])] as { source: { title: string; inclusion: Inclusion } }[]) {
      const inc = s.source.inclusion;
      c.sources.push(this.source({ title: s.source.title, match: inc.matchType ?? 'ALL', rules: this.rules(inc.conditions), picked: (inc.selections ?? []).map((x) => x.productId) }));
    }
    for (const u of (input.sourcesToUpdate ?? []) as { condition: { id: string; inclusion?: Inclusion; exclusion?: Inclusion } }[]) {
      const s = c.sources.find((x) => x.id === u.condition.id)!;
      const ex = u.condition.exclusion;
      s.excluded = [...(s.excluded ?? []), ...(ex?.selectionsToAdd ?? []).map((x) => x.productId)].filter((p) => !ex?.selectionsToRemove?.some((x) => x.productId === p));
      const inc = u.condition.inclusion ?? {};
      if (inc.matchType) s.match = inc.matchType;
      s.rules = [...s.rules.filter((r) => !inc.conditionsToDelete?.includes(r.id!)), ...this.rules(inc.conditionsToCreate)];
      s.picked = [...new Set([...s.picked, ...(inc.selectionsToAdd ?? []).map((x) => x.productId)])].filter((p) => !inc.selectionsToRemove?.some((x) => x.productId === p));
    }
  }
  async remove(_d: string, _t: string, id: string) {
    this.writes.push({ op: 'remove' });
    this.rows.delete(id);
  }
  async setPublished(_d: string, _t: string, id: string, on: boolean) {
    if (this.failPublish) throw new ShopifyUserError('Publication down');
    this.writes.push({ op: on ? 'publish' : 'unpublish' });
    this.rows.get(id)!.published = on;
    return true;
  }
}
