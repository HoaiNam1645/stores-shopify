/** Khớp với api/src/templates/template-config.ts và template-engine.ts. */

export interface OptionValue {
  value: string;
  code: string;
  swatch: string | null;
}
export interface TemplateOption {
  key: string;
  name: string;
  values: OptionValue[];
}
export type Match = Record<string, string[]>;
export interface VariantGroup {
  id: string;
  name: string;
  enabled: boolean;
  match: Match;
  price: number;
  compareAtPrice: number | null;
  cost: number | null;
  weightGrams: number;
  skuPrefix: string;
}
export interface Surcharge {
  id: string;
  name: string;
  enabled: boolean;
  match: Match;
  price: number;
  compareAtPrice: number;
  weightGrams: number;
}
export interface VariantOverride {
  key: string;
  disabled: boolean;
  price: number | null;
  compareAtPrice: number | null;
  weightGrams: number | null;
  sku: string | null;
  quantity: number | null;
}
export type FieldType = "text" | "textarea" | "number" | "date" | "select" | "radio" | "checkbox" | "image";
export interface PersonalizationField {
  id: string;
  label: string;
  type: FieldType;
  required: boolean;
  placeholder: string;
  helpText: string;
  maxLength: number | null;
  min: number | null;
  max: number | null;
  choices: string[];
  minFiles: number;
  maxFiles: number;
  maxFileMb: number;
  accept: string[];
  showWhen: { optionKey: string; values: string[] } | null;
}
export interface TemplateConfig {
  options: TemplateOption[];
  groups: VariantGroup[];
  surcharges: Surcharge[];
  overrides: VariantOverride[];
  sku: { pattern: string; uppercase: boolean };
  content: { descriptionHtml: string; seoTitle: string; seoDescription: string; handle: string };
  defaults: {
    productType: string;
    vendor: string;
    tags: string[];
    collections: string[];
    themeTemplate: string;
    category: { id: string; name: string } | null;
    status: "DRAFT" | "ACTIVE";
    trackInventory: boolean;
    /** Số lượng mỗi biến thể khi đăng (khi theo dõi kho). */
    stockQuantity: number;
    /** Vẫn bán khi hết hàng. */
    oversell: boolean;
    requiresShipping: boolean;
    taxable: boolean;
  };
  personalization: { enabled: boolean; title: string; fields: PersonalizationField[] };
}

export interface TemplateMeta {
  name: string;
  code: string;
  kind: string;
  notes: string;
}

export interface TemplateDetail extends TemplateMeta {
  id: string;
  status: "ACTIVE" | "ARCHIVED";
  version: number;
  createdAt: string;
  updatedAt: string;
  config: TemplateConfig;
}

export interface TemplateSummary {
  id: string;
  name: string;
  code: string;
  kind: string;
  status: "ACTIVE" | "ARCHIVED";
  version: number;
  updatedAt: string;
  optionNames: string[];
  groupCount: number;
  variantCount: number;
  priceMin: number | null;
  priceMax: number | null;
  /** Sản phẩm đã đăng còn trên store; > 0 thì chỉ lưu trữ được, không xoá được. */
  listingCount: number;
  personalizationFields: number;
  errorCount: number;
}

export interface TemplatePreset {
  id: string;
  name: string;
  kind: string;
  code: string;
  description: string;
}

export interface ComputedVariant {
  key: string;
  values: string[];
  groupId: string;
  groupName: string;
  price: number;
  compareAtPrice: number | null;
  cost: number | null;
  weightGrams: number;
  sku: string;
  disabled: boolean;
  /** null = không theo dõi kho. */
  quantity: number | null;
  overridden: { price: boolean; compareAtPrice: boolean; weightGrams: boolean; sku: boolean; disabled: boolean; quantity: boolean };
}

export interface Issue {
  area: string;
  message: string;
}

export interface Analysis {
  variants: ComputedVariant[];
  variantCount: number;
  disabledCount: number;
  priceMin: number | null;
  priceMax: number | null;
  errors: Issue[];
  warnings: Issue[];
  notes: Issue[];
}

export interface PreviewResult {
  analysis: Analysis;
  content: { descriptionHtml: string; seoTitle: string; seoDescription: string; handle: string };
  tokens: { sku: string[]; content: string[] };
  sampleProductCode: string;
}

export const MAX_VARIANTS = 2048;
export const MAX_OPTIONS = 3;
export const RESERVED_KEYS = ["title", "template_name", "store_name", "price_min", "price_max", "template", "product", "prefix"];
export const VARIANT_SEPARATOR = " / ";
