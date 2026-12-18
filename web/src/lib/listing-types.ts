/** Khớp với api/src/listings/*. */
import type { KeywordHit } from "./keywords";
import type { PersonalizationField } from "./template-types";

export type PublishStatus = "DRAFT" | "ACTIVE";

export interface ListingImage {
  uploadId: string;
  alt: string;
  optionKey: string | null;
  optionValue: string | null;
}

export interface VariantChoice {
  key: string;
  price: number | null;
  compareAtPrice: number | null;
  disabled: boolean;
  /** Số lượng kho riêng; null = theo số chung. */
  quantity: number | null;
}

/** Kho riêng của sản phẩm; quantity null = số lượng trong template. */
export interface ListingInventory {
  track: boolean;
  oversell: boolean;
  quantity: number | null;
}

export interface ListingInput {
  templateId: string;
  title: string;
  status: PublishStatus;
  storeIds: string[];
  excluded: Record<string, string[]>;
  variants: VariantChoice[];
  images: ListingImage[];
  /** Mô tả riêng (ví dụ từ TikTok); null = mô tả template. */
  descriptionHtml: string | null;
  source: ListingSource | null;
  reviews: { enabled: boolean; sourceProductId: string; sourceTitle: string; available: number } | null;
  /** null = theo template. */
  inventory: ListingInventory | null;
  /** Handle collection; null = theo template. */
  collections: string[] | null;
  /** Khi sửa: ghi lại toàn bộ số lượng kho lên store. */
  restock: boolean;
}

export interface ListingSource {
  platform: "TIKTOK" | "LIST_IDEAS";
  storeId: number;
  productId: string;
}

export interface UploadInfo {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  width: number | null;
  height: number | null;
  url: string;
}

export type CheckLevel = "error" | "warning" | "ok";
export interface Check {
  id: string;
  level: CheckLevel;
  message: string;
  area: string;
}

export interface PreviewVariant {
  key: string;
  values: string[];
  groupName: string;
  templatePrice: number;
  templateCompareAtPrice: number | null;
  price: number;
  compareAtPrice: number | null;
  sku: string;
  weightGrams: number;
  templateDisabled: boolean;
  excluded: boolean;
  disabled: boolean;
  ownPrice: number | null;
  ownCompareAtPrice: number | null;
  /** Số lượng khi không nhập riêng; null = không theo dõi kho. */
  templateQuantity: number | null;
  quantity: number | null;
}

export interface Preview {
  template: { id: string; name: string; code: string; version: number };
  productCode: string;
  defaultStatus: PublishStatus;
  options: { key: string; name: string; values: { value: string; swatch: string | null; excluded: boolean }[] }[];
  variants: PreviewVariant[];
  summary: { variantCount: number; priceMin: number | null; priceMax: number | null; options: { key: string; name: string; values: string[] }[] };
  inventory: { track: boolean; oversell: boolean; total: number; template: { track: boolean; oversell: boolean; quantity: number } };
  collections: { current: string[]; template: string[] };
  content: { descriptionHtml: string; seoTitle: string; seoDescription: string; handle: string };
  /** Phần khách thấy trên trang sản phẩm; descriptionHtml đã được server lọc thẻ. */
  storefront: { vendor: string; productType: string; descriptionHtml: string; personalization: { title: string; fields: PersonalizationField[] } | null };
  keywordHits: KeywordHit[];
  checks: Check[];
  errors: number;
  warnings: number;
}

export type StepState = "pending" | "running" | "done" | "failed" | "skipped";
export interface Step {
  key: string;
  label: string;
  state: StepState;
  note: string | null;
  at: string | null;
}

export type TargetStatus = "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED";
export interface ListingTarget {
  id: string;
  storeId: string | null;
  storeName: string;
  storeDomain: string;
  status: TargetStatus;
  steps: Step[];
  productId: string | null;
  productHandle: string | null;
  adminUrl: string | null;
  storefrontUrl: string | null;
  /** Trạng thái thật trên Shopify (đồng bộ): ACTIVE, DRAFT, ARCHIVED, DELETED; null = chưa có. */
  shopStatus: "ACTIVE" | "DRAFT" | "ARCHIVED" | "UNLISTED" | "DELETED" | null;
  shopSyncedAt: string | null;
  error: string | null;
  attempts: number;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface ListingView {
  id: string;
  title: string;
  productCode: string;
  handle: string;
  status: PublishStatus;
  templateId: string | null;
  templateName: string;
  templateCode: string;
  templateVersion: number;
  templateLatestVersion: number | null;
  templateArchived: boolean;
  variantCount: number;
  priceMin: number | null;
  priceMax: number | null;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
  input: ListingInput;
  source: ListingSource | null;
  images: (ListingImage & { upload: UploadInfo | null })[];
  targets: ListingTarget[];
}

export const TARGET_LABEL: Record<TargetStatus, string> = {
  QUEUED: "Đang chờ",
  RUNNING: "Đang chạy",
  SUCCEEDED: "Hoàn tất",
  FAILED: "Lỗi",
};

export function money(n: number | null | undefined): string {
  return n === null || n === undefined ? "—" : n.toFixed(2);
}

export function priceRange(min: number | null, max: number | null): string {
  if (min === null || max === null) return "—";
  return min === max ? money(min) : `${money(min)} – ${money(max)}`;
}
