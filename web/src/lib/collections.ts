/** Khớp với api/src/collections/*. */
export interface CollectionSummary {
  id: string;
  handle: string;
  title: string;
  productsCount: number | null;
  imageUrl: string | null;
  kind: "SMART" | "MANUAL";
  conditionCount: number;
  published: boolean | null;
  updatedAt: string;
}

export type RuleField = "TAG" | "TITLE" | "TYPE" | "VENDOR" | "VARIANT_TITLE" | "PRICE" | "COMPARE_AT_PRICE" | "INVENTORY";

export interface CollectionRule {
  id: string | null;
  field: RuleField;
  relation: string;
  values: string[];
  valueMatch: "ANY" | "ALL" | null;
}

export interface CollectionRules {
  match: "ALL" | "ANY";
  conditions: CollectionRule[];
}

export interface CollectionDetail extends CollectionSummary {
  descriptionHtml: string;
  seoTitle: string;
  seoDescription: string;
  sortOrder: string;
  rules: CollectionRules;
  otherConditions: string[];
  rulesLocked: boolean;
  templates: string[];
  adminUrl: string;
  storefrontUrl: string | null;
}

export interface CollectionProduct {
  id: string;
  title: string;
  status: string;
  imageUrl: string | null;
  totalInventory: number;
}

const TEXT = ["EQUALS", "NOT_EQUALS", "CONTAINS", "DOES_NOT_CONTAIN", "STARTS_WITH", "ENDS_WITH"];
export const RULE_FIELDS: Record<RuleField, { label: string; kind: "text" | "money" | "int"; relations: string[] }> = {
  TAG: { label: "Tag", kind: "text", relations: ["TAGGED_WITH", "NOT_TAGGED_WITH"] },
  TITLE: { label: "Tên sản phẩm", kind: "text", relations: TEXT },
  TYPE: { label: "Product type", kind: "text", relations: TEXT },
  VENDOR: { label: "Vendor", kind: "text", relations: TEXT },
  VARIANT_TITLE: { label: "Tên biến thể", kind: "text", relations: TEXT },
  PRICE: { label: "Giá", kind: "money", relations: ["GREATER_THAN", "LESS_THAN", "EQUALS", "NOT_EQUALS"] },
  COMPARE_AT_PRICE: { label: "Giá gạch ngang", kind: "money", relations: ["IS_SET", "IS_NOT_SET", "GREATER_THAN", "LESS_THAN", "EQUALS", "NOT_EQUALS"] },
  INVENTORY: { label: "Tồn kho", kind: "int", relations: ["GREATER_THAN", "LESS_THAN", "EQUALS"] },
};

export const RELATION_LABEL: Record<string, string> = {
  TAGGED_WITH: "có một trong",
  NOT_TAGGED_WITH: "không có",
  EQUALS: "là",
  NOT_EQUALS: "không phải",
  CONTAINS: "chứa",
  DOES_NOT_CONTAIN: "không chứa",
  STARTS_WITH: "bắt đầu bằng",
  ENDS_WITH: "kết thúc bằng",
  GREATER_THAN: "lớn hơn",
  LESS_THAN: "nhỏ hơn",
  IS_SET: "có đặt",
  IS_NOT_SET: "không đặt",
};
export const needsValue = (relation: string) => relation !== "IS_SET" && relation !== "IS_NOT_SET";

export const SORT_ORDERS: [string, string][] = [
  ["BEST_SELLING", "Bán chạy nhất"],
  ["MOST_RELEVANT", "Phù hợp nhất"],
  ["ALPHA_ASC", "Tên A → Z"],
  ["ALPHA_DESC", "Tên Z → A"],
  ["PRICE_DESC", "Giá cao → thấp"],
  ["PRICE_ASC", "Giá thấp → cao"],
  ["CREATED_DESC", "Mới nhất"],
  ["CREATED", "Cũ nhất"],
  ["MANUAL", "Tự sắp xếp (trên Shopify)"],
];

/** gid://shopify/Collection/123 → 123 */
export const gidNumber = (gid: string) => gid.split("/").pop()!;

export const toHandle = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
