import type { CollectionWrite, ShopifyCollections, SourceView } from './shopify-collections.js';

/**
 * Thêm, gỡ sản phẩm của một collection. Một sản phẩm có thể vào collection bằng hai đường: được chọn tay
 * hoặc khớp điều kiện. Gỡ hẳn = bỏ chọn tay và đưa vào danh sách loại trừ của nguồn có điều kiện.
 */
export const SOURCE_TITLE = 'Products';
type Shop = Pick<ShopifyCollections, 'update' | 'detail' | 'selections' | 'contains'>;
export type Selections = Map<string, { picked: string[]; excluded: string[] }>;

const refs = (ids: string[]) => ids.map((productId) => ({ productId }));
const hasConditions = (s: SourceView) => s.rules.length + s.otherConditions.length > 0;

export function planAdd(sources: SourceView[], sel: Selections, ids: string[]): CollectionWrite {
  const own = sources.filter((s) => s.editable);
  // Ưu tiên nguồn chỉ chọn tay; không có thì nguồn riêng bất kỳ; chưa có nguồn nào thì tạo.
  const target = own.find((s) => !hasConditions(s)) ?? own[0];
  const updates = own.flatMap((s) => {
    const excluded = sel.get(s.id)?.excluded ?? [];
    if (s !== target && !excluded.length) return [];
    return [{ condition: { id: s.id, ...(s === target ? { inclusion: { selectionsToAdd: refs(ids) } } : {}), ...(excluded.length ? { exclusion: { selectionsToRemove: refs(excluded) } } : {}) } }];
  });
  return target ? { sourcesToUpdate: updates } : { sourcesToCreate: [{ source: { title: SOURCE_TITLE, inclusion: { selections: refs(ids) } } }] };
}

/** exclude = false: chỉ bỏ chọn tay, sản phẩm khớp điều kiện vẫn ở lại. null = không có gì để ghi. */
export function planRemove(sources: SourceView[], sel: Selections, ids: string[], exclude: boolean): CollectionWrite | null {
  const updates = sources
    .filter((s) => s.editable)
    .flatMap((s) => {
      const cur = sel.get(s.id);
      const picked = cur?.picked ?? [];
      const add = exclude && hasConditions(s) ? ids.filter((id) => !cur?.excluded.includes(id)) : [];
      if (!picked.length && !add.length) return [];
      return [{ condition: { id: s.id, ...(picked.length ? { inclusion: { selectionsToRemove: refs(picked) } } : {}), ...(add.length ? { exclusion: { selectionsToAdd: refs(add) } } : {}) } }];
    });
  return updates.length ? { sourcesToUpdate: updates } : null;
}

export async function addToCollection(shop: Shop, domain: string, token: string, id: string, sources: SourceView[], ids: string[]): Promise<void> {
  const sel = await shop.selections(domain, token, sources, ids);
  await shop.update(domain, token, id, planAdd(sources, sel, ids));
}

export async function removeFromCollection(shop: Shop, domain: string, token: string, id: string, sources: SourceView[], ids: string[], exclude = true): Promise<void> {
  const sel = await shop.selections(domain, token, sources, ids);
  const write = planRemove(sources, sel, ids, exclude);
  if (write) await shop.update(domain, token, id, write);
}

/** Shopify xếp lại collection sau một lúc ngắn: hỏi lại vài lần tới khi kết quả đúng ý. Trả các sản phẩm đang có trong collection. */
export async function settle(shop: Shop, domain: string, token: string, id: string, ids: string[], want: 'in' | 'out', waitMs = 500, tries = 8): Promise<Set<string>> {
  for (let n = 1; ; n++) {
    const inside = await shop.contains(domain, token, id, ids);
    if (n >= tries || (want === 'in' ? inside.size === ids.length : inside.size === 0)) return inside;
    await new Promise((r) => setTimeout(r, waitMs));
  }
}
