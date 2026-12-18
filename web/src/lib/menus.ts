import type { CollectionSummary } from "./collections";
import type { MenuItem, MenuItemType, MenuNode, TreeDiff } from "./menu-tree";

/** Khớp với api/src/menus/*. */
export interface MenuSummary {
  id: string;
  handle: string;
  title: string;
  isDefault: boolean;
  topItems: string[];
}

export interface MenuDetail {
  id: string;
  handle: string;
  title: string;
  isDefault: boolean;
  items: MenuItem[];
  /** Dấu vân tay lúc đọc, gửi lại khi lưu để phát hiện menu bị đổi ở nơi khác. */
  hash: string;
}

/** null = collection đã bị xoá. Không có khoá = không đọc được tình trạng. */
export type CollectionStatuses = Record<string, Pick<CollectionSummary, "title" | "productsCount" | "published"> | null>;

export interface MenuResponse {
  menu: MenuDetail;
  collections: CollectionStatuses;
  canWrite: boolean;
}

export interface MenuSaved {
  /** null = đã ghi xong nhưng chưa đọc lại được. */
  menu: MenuDetail | null;
  collections: CollectionStatuses;
  warning: string | null;
}

export const SCOPE_MISSING = "MENU_SCOPE_MISSING";

export const TYPE_LABEL: Record<MenuItemType, string> = {
  FRONTPAGE: "Trang chủ",
  COLLECTION: "Collection",
  COLLECTIONS: "Tất cả collection",
  PRODUCT: "Sản phẩm",
  CATALOG: "Tất cả sản phẩm",
  PAGE: "Trang",
  BLOG: "Blog",
  ARTICLE: "Bài viết",
  SEARCH: "Tìm kiếm",
  SHOP_POLICY: "Chính sách",
  HTTP: "Link tự nhập",
  METAOBJECT: "Metaobject",
  CUSTOMER_ACCOUNT_PAGE: "Trang tài khoản khách",
};

export const FIXED_URL: Partial<Record<MenuItemType, string>> = { FRONTPAGE: "/", COLLECTIONS: "/collections", CATALOG: "/collections/all", SEARCH: "/search" };
/** Loại thêm được và đổi đích được; loại khác chỉ đổi tên và di chuyển. */
export const EDITABLE_TYPES: MenuItemType[] = ["COLLECTION", "PRODUCT", "FRONTPAGE", "CATALOG", "COLLECTIONS", "SEARCH", "HTTP"];

export function statusWarnings(s: CollectionStatuses[string] | undefined): string[] {
  if (s === undefined) return [];
  if (s === null) return ["Collection đã bị xoá"];
  return [...(s.productsCount === 0 ? ["0 sản phẩm"] : []), ...(s.published === false ? ["Chưa hiện trên Online Store"] : [])];
}

export function nodeWarnings(n: Pick<MenuNode, "type" | "resourceId">, statuses: CollectionStatuses): string[] {
  if (n.type !== "COLLECTION") return [];
  return statusWarnings(n.resourceId ? statuses[n.resourceId] : null);
}

export function diffText(d: TreeDiff): string {
  const parts = [d.added && `thêm ${d.added}`, d.changed && `sửa ${d.changed}`, d.moved && `di chuyển ${d.moved}`, d.removed && `xoá ${d.removed}`].filter(Boolean);
  return parts.length ? `${parts.join(", ")} mục` : "";
}
