export type Role = "ADMIN" | "USER";

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: "ACTIVE" | "LOCKED";
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  /** Chỉ có với User trong danh sách tài khoản (Admin dùng mọi store). */
  storeIds?: string[];
}

export type StoreStatus = "CONNECTED" | "TOKEN_ERROR" | "UNINSTALLED";

export interface Store {
  id: string;
  name: string;
  domain: string;
  status: StoreStatus;
  shopName: string | null;
  currency: string | null;
  timezone: string | null;
  themeName: string | null;
  missingScopes: string[];
  productsCount: number | null;
  ordersToday: number | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  createdAt: string;
  clientIdPreview?: string;
  grantedScopes?: string[];
  tokenExpiresAt?: string | null;
  /** Số User được gán (chỉ Admin thấy). */
  memberCount?: number;
}

export interface StoreInspection {
  domain: string;
  shopName: string;
  currency: string;
  timezone: string;
  grantedScopes: string[];
  missingScopes: string[];
  productsCount: number | null;
  ordersToday: number | null;
  themeName: string | null;
}

/** Giữ khớp với REQUIRED_SCOPES ở backend (api/src/stores/shopify.client.ts). */
export const REQUIRED_SCOPES: { scope: string; why: string }[] = [
  { scope: "write_products", why: "tạo và sửa sản phẩm" },
  { scope: "write_publications", why: "đưa sản phẩm lên Online Store" },
  { scope: "write_files", why: "tải ảnh sản phẩm" },
  { scope: "read_themes", why: "kiểm tra theme template" },
  { scope: "read_orders", why: "đếm đơn hôm nay" },
  { scope: "read_reports", why: "thống kê doanh thu và traffic" },
];
