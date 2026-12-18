/** Thao tác trên cây menu. Hàm thuần, không import gì để chạy test bằng `npm run test:unit`. */

export type MenuItemType = "FRONTPAGE" | "COLLECTION" | "COLLECTIONS" | "PRODUCT" | "CATALOG" | "PAGE" | "BLOG" | "ARTICLE" | "SEARCH" | "SHOP_POLICY" | "HTTP" | "METAOBJECT" | "CUSTOMER_ACCOUNT_PAGE";

/** Giới hạn của Shopify. */
export const MAX_DEPTH = 3;

/** Mục đọc từ Shopify. */
export interface MenuItem {
  id: string;
  title: string;
  type: MenuItemType;
  url: string | null;
  resourceId: string | null;
  tags: string[];
  items: MenuItem[];
}

/** Mục đang sửa. key cố định trong lúc sửa; id = null là mục chưa có trên Shopify. */
export interface MenuNode {
  key: string;
  id: string | null;
  title: string;
  type: MenuItemType;
  url: string | null;
  resourceId: string | null;
  items: MenuNode[];
}

export type NodeFields = Pick<MenuNode, "title" | "type" | "url" | "resourceId">;

export interface FlatNode {
  node: MenuNode;
  /** 1 = ngoài cùng. */
  depth: number;
  parent: MenuNode | null;
  index: number;
  siblings: MenuNode[];
}

let seq = 0;
export const newNode = (f: NodeFields): MenuNode => ({ key: `new-${++seq}`, id: null, title: f.title, type: f.type, url: f.url, resourceId: f.resourceId, items: [] });
export const toNodes = (items: MenuItem[]): MenuNode[] => items.map((i) => ({ key: i.id, id: i.id, title: i.title, type: i.type, url: i.url, resourceId: i.resourceId, items: toNodes(i.items) }));

export interface ItemPayload extends NodeFields {
  id?: string;
  items: ItemPayload[];
}
/** Dữ liệu gửi API: luôn đủ cây, mục cũ kèm id, mục mới không có id. */
export const toPayload = (nodes: MenuNode[]): ItemPayload[] =>
  nodes.map((n) => ({ ...(n.id ? { id: n.id } : {}), title: n.title, type: n.type, url: n.url, resourceId: n.resourceId, items: toPayload(n.items) }));

export const flatten = (nodes: MenuNode[], depth = 1, parent: MenuNode | null = null): FlatNode[] =>
  nodes.flatMap((node, index) => [{ node, depth, parent, index, siblings: nodes }, ...flatten(node.items, depth + 1, node)]);

export const countItems = (nodes: MenuNode[]): number => nodes.reduce((n, x) => n + 1 + countItems(x.items), 0);
/** Số cấp của một mục tính cả mục con. */
const height = (n: MenuNode): number => 1 + Math.max(0, ...n.items.map(height));
const find = (nodes: MenuNode[], key: string) => flatten(nodes).find((f) => f.node.key === key);

/** Thay danh sách chứa mục ngoài cùng (parentKey = null) hoặc danh sách con của một mục. */
function mapSiblings(nodes: MenuNode[], parentKey: string | null, fn: (list: MenuNode[]) => MenuNode[]): MenuNode[] {
  if (parentKey === null) return fn(nodes);
  return nodes.map((n) => (n.key === parentKey ? { ...n, items: fn(n.items) } : n.items.length ? { ...n, items: mapSiblings(n.items, parentKey, fn) } : n));
}

export const can = {
  up: (f: FlatNode) => f.index > 0,
  down: (f: FlatNode) => f.index < f.siblings.length - 1,
  /** Thành con của mục ngay trên, nếu cả nhánh vẫn trong 3 cấp. */
  indent: (f: FlatNode) => f.index > 0 && f.depth + height(f.node) <= MAX_DEPTH,
  outdent: (f: FlatNode) => f.parent !== null,
  addChild: (f: FlatNode) => f.depth < MAX_DEPTH,
};

/** Đổi chỗ với mục cùng cấp; mục con đi theo. */
export function move(nodes: MenuNode[], key: string, dir: "up" | "down"): MenuNode[] {
  const f = find(nodes, key);
  if (!f || !can[dir](f)) return nodes;
  return mapSiblings(nodes, f.parent?.key ?? null, (list) => {
    const out = [...list];
    const to = f.index + (dir === "up" ? -1 : 1);
    [out[f.index], out[to]] = [out[to], out[f.index]];
    return out;
  });
}

export function indent(nodes: MenuNode[], key: string): MenuNode[] {
  const f = find(nodes, key);
  if (!f || !can.indent(f)) return nodes;
  const into = f.siblings[f.index - 1].key;
  return mapSiblings(nodes, f.parent?.key ?? null, (list) => list.filter((n) => n.key !== key).map((n) => (n.key === into ? { ...n, items: [...n.items, f.node] } : n)));
}

/** Ra ngoài một cấp, đứng ngay sau mục cha cũ. */
export function outdent(nodes: MenuNode[], key: string): MenuNode[] {
  const f = find(nodes, key);
  if (!f?.parent) return nodes;
  const parentKey = f.parent.key;
  const grand = find(nodes, parentKey)!.parent?.key ?? null;
  return mapSiblings(remove(nodes, key), grand, (list) => list.flatMap((n) => (n.key === parentKey ? [n, f.node] : [n])));
}

export function remove(nodes: MenuNode[], key: string): MenuNode[] {
  return nodes.filter((n) => n.key !== key).map((n) => (n.items.length ? { ...n, items: remove(n.items, key) } : n));
}

export function update(nodes: MenuNode[], key: string, patch: Partial<NodeFields>): MenuNode[] {
  return nodes.map((n) => (n.key === key ? { ...n, ...patch } : n.items.length ? { ...n, items: update(n.items, key, patch) } : n));
}

/** Thêm vào cuối danh sách con của parentKey, hoặc cuối menu khi null. */
export function add(nodes: MenuNode[], parentKey: string | null, list: MenuNode[]): MenuNode[] {
  const parent = parentKey === null ? null : find(nodes, parentKey);
  if (parentKey !== null && !parent) return nodes;
  if ((parent?.depth ?? 0) + Math.max(0, ...list.map(height)) > MAX_DEPTH) return nodes;
  return mapSiblings(nodes, parentKey, (cur) => [...cur, ...list]);
}

export interface TreeDiff {
  added: number;
  changed: number;
  moved: number;
  removed: number;
}

/** So cây đang sửa với cây lúc mở. Mục bị đẩy chỗ vì mục khác chen vào không tính là di chuyển. */
export function diffTree(base: MenuNode[], next: MenuNode[]): TreeDiff {
  const old = new Map(flatten(base).map((f) => [f.node.key, f]));
  const now = flatten(next);
  const kept = now.filter((f) => old.has(f.node.key));
  const parentOf = (f: FlatNode) => f.parent?.key ?? null;
  const changed = kept.filter(({ node }) => {
    const o = old.get(node.key)!.node;
    return o.title !== node.title || o.type !== node.type || o.url !== node.url || o.resourceId !== node.resourceId;
  }).length;
  const stayed = kept.filter((f) => parentOf(f) === parentOf(old.get(f.node.key)!));
  let inOrder = 0;
  for (const parent of new Set(stayed.map(parentOf))) inOrder += longestIncreasing(stayed.filter((f) => parentOf(f) === parent).map((f) => old.get(f.node.key)!.index));
  return { added: now.length - kept.length, changed, moved: kept.length - inOrder, removed: old.size - kept.length };
}

/** Độ dài dãy con tăng dài nhất: số mục vẫn giữ đúng thứ tự với nhau. */
function longestIncreasing(xs: number[]): number {
  const best: number[] = [];
  xs.forEach((x, i) => best.push(1 + Math.max(0, ...best.slice(0, i).filter((_, j) => xs[j] < x))));
  return Math.max(0, ...best);
}

/** Giống isSafeUrl ở api/src/menus/menu-tree.ts: https://… hoặc đường dẫn trong store. */
export function isSafeUrl(url: string): boolean {
  if (/[\s\u0000-\u001f]/.test(url)) return false;
  if (url.startsWith("/")) return !/^\/[/\\]/.test(url);
  return /^https:\/\/[^/\\?#]+/i.test(url) && URL.canParse(url);
}
