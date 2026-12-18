import type { UploadInfo } from "./listing-types";

/** Khớp với api/src/ideas. */
export interface IdeaSyncRun {
  id: string;
  status: "RUNNING" | "SUCCEEDED" | "PARTIAL" | "FAILED";
  pagesDone: number;
  pagesTotal: number | null;
  products: number;
  stores: number;
  removed: number;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface IdeaSummary {
  team: string;
  products: number;
  storesWithProducts: number;
  totalStores: number;
  sold30d: number;
  sold7d: number;
  soldToday: number;
  soldYesterday: number;
  top: { storeId: number; productId: string; title: string; soldToday: number; soldYesterday: number } | null;
  lastRun: IdeaSyncRun | null;
  lastSyncedAt: string | null;
}

export interface IdeaStore {
  id: number;
  name: string;
  shopCode: string;
  hasToken: boolean;
  productCount: number;
  sold30d: number;
  localProducts: number;
}

export interface IdeaProduct {
  storeId: number;
  productId: string;
  storeName: string;
  shopCode: string;
  title: string;
  status: string;
  image: string | null;
  priceMin: number | null;
  priceMax: number | null;
  currency: string;
  skuCount: number;
  soldToday: number;
  soldYesterday: number;
  sold7d: number;
  sold30d: number;
  orders30d: number;
  perDay: number;
  hasDetail: boolean;
  published: IdeaPublished | null;
}

/** Sản phẩm Macor đã đăng lấy sản phẩm này làm mẫu. */
export interface IdeaPublished {
  listings: number;
  stores: string[];
  running: boolean;
  lastAt: string;
}

export interface IdeaListing {
  /** null: lượt đăng của người khác, không mở được. */
  id: string | null;
  title: string;
  templateName: string;
  createdAt: string;
  createdBy: string | null;
  targets: { storeName: string; status: "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" }[];
}

/** POST /ideas/products/:s/:p/prepare */
export interface IdeaPrepare {
  source: { platform: "TIKTOK" | "LIST_IDEAS"; storeId: number; productId: string };
  idea: { storeName: string; title: string; image: string | null; currency: string; priceMin: number | null; priceMax: number | null; sold30d: number; skuCount: number; category: string | null };
  title: string;
  descriptionHtml: string;
  images: { upload: UploadInfo; tiktokValue: string | null }[];
  published: IdeaListing[];
  reviewSource: { productId: string; title: string; available: number; query: string } | null;
  warnings: string[];
}

/** POST /ideas/products/:s/:p/match */
/** Điều chỉnh giá TikTok khi đăng (api/src/ideas/idea-publish.ts). */
export interface CompareRule {
  /** multiply: giá bán × factor; tiktok: giá gạch TikTok nếu có; none: không có giá gạch. */
  mode: "multiply" | "tiktok" | "none";
  factor: number;
}
export interface PriceRule {
  mode: "none" | "percent" | "amount";
  value: number;
  round99: boolean;
  compare: CompareRule;
}
export type PriceSource = "TIKTOK" | "TEMPLATE";
/** Mặc định: giữ giá TikTok, giá gạch = giá bán × 1.3. */
export const NO_RULE: PriceRule = { mode: "none", value: 0, round99: false, compare: { mode: "multiply", factor: 1.3 } };

export interface IdeaMatch {
  templateId: string;
  priceSource: PriceSource;
  priceRule: PriceRule;
  pricing: { source: PriceSource; priced: number; unpriced: string[]; merged: number; min: number | null; max: number | null };
  excluded: Record<string, string[]>;
  /** Biến thể tắt (TikTok không bán) và biến thể có giá TikTok (giá riêng của sản phẩm). */
  variants: { key: string; price: number | null; compareAtPrice: number | null; disabled: boolean }[];
  options: { key: string; name: string; status: "matched" | "unmatched"; matched: string[]; dropped: string[] }[];
  tiktokUnmatched: { name: string; values: string[] }[];
  variantCount: number;
  templateVariantCount: number;
  imageOptions: Record<string, { optionKey: string; optionValue: string }>;
  warnings: string[];
}

export interface IdeaVariant {
  sku_id: string;
  sku: string | null;
  options: Record<string, string>;
  price: number | null;
  compare_at_price: number | null;
  inventory: number | null;
  image: string | null;
  sold_30d: number;
}

export interface IdeaDetail {
  storeId: number;
  storeName: string;
  shopCode: string;
  productId: string;
  status: string;
  currency: string;
  title: string;
  descriptionHtml: string;
  images: string[];
  sizeChart: string | null;
  category: { id: string; name: string } | null;
  brand: string | null;
  options: { name: string; values: string[] }[];
  variants: IdeaVariant[];
  package: { weight_grams: number | null; length: number | null; width: number | null; height: number | null; unit: string | null } | null;
  sales: { soldToday: number; soldYesterday: number; sold7d: number; sold30d: number; orders30d: number; perDay: number };
  priceMin: number | null;
  priceMax: number | null;
  inventory: number;
  felineSyncedAt: string | null;
  fetchedAt: string | null;
  warnings: string[];
}

export const SORTS = [
  { value: "sold_30d", label: "Bán chạy 30 ngày" },
  { value: "sold_7d", label: "Bán chạy 7 ngày" },
  { value: "sold_today", label: "Bán chạy hôm nay" },
  { value: "sold_yesterday", label: "Bán chạy hôm qua" },
  { value: "newest", label: "Mới đăng" },
  { value: "price_asc", label: "Giá thấp → cao" },
  { value: "price_desc", label: "Giá cao → thấp" },
] as const;

export function priceText(min: number | null, max: number | null, currency = "USD"): string {
  const f = (n: number) => n.toLocaleString("en-US", { style: "currency", currency, minimumFractionDigits: 2 });
  if (min === null && max === null) return "—";
  if (min === null || max === null || min === max) return f((min ?? max)!);
  return `${f(min)} – ${f(max)}`;
}

export const n = (x: number) => x.toLocaleString("vi-VN");

/** Tự nhận diện template (api/src/ideas/template-suggest.ts). */
export type SuggestConfidence = "high" | "medium" | "low";
export interface TemplateCandidate {
  templateId: string;
  code: string;
  name: string;
  covered: number;
  total: number;
  reasons: string[];
  blockers: string[];
}
export interface TemplateSuggestion {
  templateId: string | null;
  confidence: SuggestConfidence;
  summary: string;
  candidates: TemplateCandidate[];
}

export const CONFIDENCE: Record<SuggestConfidence, { label: string; chip: string }> = {
  high: { label: "Tự nhận diện", chip: "chip-success" },
  medium: { label: "Cần xác nhận", chip: "chip-warning" },
  low: { label: "Không nhận diện được", chip: "chip-danger" },
};

/** Ngày tính số bán: theo giờ Los Angeles (ngày bán của shop TikTok US), số tại lần đồng bộ gần nhất. */
export const DAY_SALES_HINT = "Số bán chính xác theo ngày giờ Mỹ (Los Angeles), tại lần đồng bộ gần nhất";
