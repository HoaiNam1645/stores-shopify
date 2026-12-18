import type { PriceRule, PriceSource, TemplateSuggestion } from "./ideas";
import type { Check, PublishStatus, TargetStatus } from "./listing-types";

/** Khớp với api/src/batches. */
export interface BatchSettings {
  /** "" = tự nhận diện từng sản phẩm. */
  templateId: string;
  storeIds: string[];
  status: PublishStatus;
  descriptionSource: "TIKTOK" | "TEMPLATE";
  priceSource: PriceSource;
  priceRule: PriceRule;
}

export interface ReviewRow {
  storeId: number;
  productId: string;
  /** Template đã dùng để xem lại; null = chưa chọn được (phải chọn tay). */
  templateId: string | null;
  suggestion: Omit<TemplateSuggestion, "candidates"> & { candidates: TemplateSuggestion["candidates"] };
  title: string;
  originalTitle: string;
  image: string | null;
  imageCount: number;
  variantCount: number;
  templateVariantCount: number;
  priceMin: number | null;
  priceMax: number | null;
  tiktokUnmatched: { name: string; values: string[] }[];
  matchWarnings: string[];
  pricing: { source: PriceSource; priced: number; unpriced: number; merged: number };
  reviewSource: { enabled?: boolean; sourceProductId?: string; sourceTitle?: string; productId?: string; title?: string; available: number } | null;
  checks: Check[];
  duplicate: string[];
  errors: number;
}

export type BatchItemState = "pending" | "preparing" | "failed" | "publishing" | "done" | "publish_failed";

export interface BatchCounts {
  total: number;
  done: number;
  failed: number;
  running: number;
  finished: boolean;
}

export interface BatchItem {
  id: string;
  position: number;
  ideaStoreId: number;
  ideaProductId: string;
  title: string;
  template: { id: string; code: string; name: string } | null;
  image: string | null;
  state: BatchItemState;
  error: string | null;
  listingId: string | null;
  variantCount: number | null;
  targets: { id: string; storeName: string; status: TargetStatus; error: string | null; adminUrl: string | null }[];
}

export interface BatchView {
  id: string;
  templateId: string | null;
  templateName: string;
  stores: string[];
  status: PublishStatus;
  descriptionSource: "TIKTOK" | "TEMPLATE";
  priceSource: PriceSource;
  priceRule: PriceRule | null;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  counts: BatchCounts;
  items: BatchItem[];
}

export interface BatchSummary {
  id: string;
  templateName: string;
  status: PublishStatus;
  total: number;
  createdBy: string | null;
  createdAt: string;
  counts: BatchCounts;
}

export const ITEM_STATE: Record<BatchItemState, { label: string; chip: string }> = {
  pending: { label: "Chờ chuẩn bị", chip: "chip-neutral" },
  preparing: { label: "Đang tải ảnh", chip: "chip-info" },
  publishing: { label: "Đang đăng", chip: "chip-info" },
  done: { label: "Hoàn tất", chip: "chip-success" },
  failed: { label: "Lỗi chuẩn bị", chip: "chip-danger" },
  publish_failed: { label: "Lỗi khi đăng", chip: "chip-danger" },
};
