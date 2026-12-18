import { z } from 'zod';

/**
 * Điều kiện của collection tự động, và cách đổi qua lại với "sources" của Shopify 2026-10.
 * Thuần hàm. Loại điều kiện hệ thống chưa sửa được (danh mục, metafield, cân nặng…) giữ nguyên trên store, chỉ hiện tên.
 */
const TEXT = ['EQUALS', 'NOT_EQUALS', 'CONTAINS', 'DOES_NOT_CONTAIN', 'STARTS_WITH', 'ENDS_WITH'] as const;

interface FieldDef {
  /** Tên kiểu GraphQL sau tiền tố CollectionSourceInclusionCondition. */
  type: string;
  /** Khoá trong CollectionSourceInclusionConditionInput. */
  input: string;
  kind: 'text' | 'money' | 'int';
  relations: readonly string[];
}

export const RULE_FIELDS = {
  TAG: { type: 'ProductTag', input: 'productTag', kind: 'text', relations: ['TAGGED_WITH', 'NOT_TAGGED_WITH'] },
  TITLE: { type: 'ProductTitle', input: 'productTitle', kind: 'text', relations: TEXT },
  TYPE: { type: 'ProductType', input: 'productType', kind: 'text', relations: TEXT },
  VENDOR: { type: 'ProductVendor', input: 'productVendor', kind: 'text', relations: TEXT },
  VARIANT_TITLE: { type: 'VariantTitle', input: 'variantTitle', kind: 'text', relations: TEXT },
  PRICE: { type: 'VariantPrice', input: 'variantPrice', kind: 'money', relations: ['EQUALS', 'NOT_EQUALS', 'GREATER_THAN', 'LESS_THAN'] },
  COMPARE_AT_PRICE: { type: 'VariantCompareAtPrice', input: 'variantCompareAtPrice', kind: 'money', relations: ['EQUALS', 'NOT_EQUALS', 'GREATER_THAN', 'LESS_THAN', 'IS_SET', 'IS_NOT_SET'] },
  INVENTORY: { type: 'VariantInventory', input: 'variantInventory', kind: 'int', relations: ['EQUALS', 'GREATER_THAN', 'LESS_THAN'] },
} as const satisfies Record<string, FieldDef>;

export type RuleField = keyof typeof RULE_FIELDS;
const FIELD_NAMES = Object.keys(RULE_FIELDS) as [RuleField, ...RuleField[]];
const NO_VALUE = new Set(['IS_SET', 'IS_NOT_SET']);
const NEGATIVE = new Set(['NOT_EQUALS', 'DOES_NOT_CONTAIN', 'NOT_TAGGED_WITH']);

export const ruleSchema = z
  .object({
    /** id điều kiện đã có trên store; null = điều kiện mới. */
    id: z.string().max(300).nullable().default(null),
    field: z.enum(FIELD_NAMES, { message: 'Loại điều kiện không hợp lệ' }),
    relation: z.string().max(40),
    values: z.array(z.string().trim().min(1).max(255)).max(100).default([]),
    /** Nhiều giá trị: khớp một hay mọi giá trị. null = tự chọn theo phép so sánh. */
    valueMatch: z.enum(['ANY', 'ALL']).nullable().default(null),
  })
  .superRefine((r, c) => {
    const def: FieldDef = RULE_FIELDS[r.field];
    const bad = (message: string) => c.addIssue({ code: 'custom', message });
    if (!def.relations.includes(r.relation)) return bad('Phép so sánh không dùng được cho loại điều kiện này');
    if (NO_VALUE.has(r.relation)) return;
    if (!r.values.length) return bad('Điều kiện chưa có giá trị');
    if (def.kind === 'text') return;
    if (r.values.length > 1) return bad('Điều kiện số chỉ nhận một giá trị');
    const ok = def.kind === 'int' ? /^-?\d{1,9}$/.test(r.values[0]!) : /^\d{1,12}(\.\d{1,2})?$/.test(r.values[0]!);
    if (!ok) bad(def.kind === 'int' ? 'Số lượng kho phải là số nguyên' : 'Giá phải là số, ví dụ 19.99');
  });

export const rulesSchema = z.object({
  match: z.enum(['ALL', 'ANY']),
  conditions: z.array(ruleSchema).max(60, 'Tối đa 60 điều kiện'),
});

export type Rule = z.output<typeof ruleSchema>;
export type Rules = z.output<typeof rulesSchema>;

/**
 * Mảnh GraphQL đọc mọi điều kiện. Trường cùng tên ở các kiểu khác nhau phải đặt alias riêng
 * (GraphQL không cho trộn hai enum khác nhau dưới một tên).
 */
export const CONDITION_FRAGMENT = `id __typename ${(Object.entries(RULE_FIELDS) as [RuleField, FieldDef][])
  .map(([k, d]) => {
    const body = d.kind === 'text' ? `${k}_rel: relation ${k}_match: matchType ${k}_values: values` : d.kind === 'money' ? `${k}_rel: relation ${k}_money: value { amount }` : `${k}_rel: relation ${k}_int: value`;
    return `... on CollectionSourceInclusionCondition${d.type} { ${body} }`;
  })
  .join(' ')}`;

export type RawCondition = { id: string; __typename: string } & Record<string, unknown>;

const PREFIX = 'CollectionSourceInclusionCondition';

/** null = loại điều kiện chưa hỗ trợ sửa. */
export function toRule(c: RawCondition): Rule | null {
  const entry = (Object.entries(RULE_FIELDS) as [RuleField, FieldDef][]).find(([, d]) => c.__typename === PREFIX + d.type);
  if (!entry) return null;
  const [field, def] = entry;
  const relation = String(c[`${field}_rel`]);
  if (!def.relations.includes(relation)) return null;
  if (def.kind === 'text') return { id: c.id, field, relation, values: (c[`${field}_values`] as string[]) ?? [], valueMatch: (c[`${field}_match`] as 'ANY' | 'ALL') ?? 'ANY' };
  const v = def.kind === 'money' ? (c[`${field}_money`] as { amount: string } | null)?.amount : c[`${field}_int`];
  return { id: c.id, field, relation, values: v === null || v === undefined || NO_VALUE.has(relation) ? [] : [`${v as string | number}`], valueMatch: null };
}

/** Tên dễ đọc của điều kiện chưa hỗ trợ, ví dụ "ProductCategory" → "Product category". */
export function conditionLabel(c: RawCondition): string {
  const s = c.__typename.replace(PREFIX, '').replace(/([a-z])([A-Z])/g, '$1 $2');
  return s.charAt(0) + s.slice(1).toLowerCase();
}

/** Phủ định ("không chứa A, B") phải đúng với mọi giá trị; khẳng định thì khớp một là đủ. */
const defaultMatch = (relation: string) => (NEGATIVE.has(relation) ? 'ALL' : 'ANY');

export function toConditionInput(r: Rule, currencyCode: string): Record<string, unknown> {
  const def: FieldDef = RULE_FIELDS[r.field];
  if (def.kind === 'text') return { [def.input]: { relation: r.relation, values: r.values, matchType: r.valueMatch ?? defaultMatch(r.relation) } };
  if (NO_VALUE.has(r.relation)) return { [def.input]: { relation: r.relation } };
  const value = def.kind === 'money' ? { amount: r.values[0]!, currencyCode } : Number(r.values[0]);
  return { [def.input]: { relation: r.relation, value } };
}

const num = (s: string | undefined) => (s === undefined ? null : Number(s));
function same(a: Rule, b: Rule): boolean {
  if (a.field !== b.field || a.relation !== b.relation) return false;
  if (RULE_FIELDS[a.field].kind !== 'text') return num(a.values[0]) === num(b.values[0]);
  if ((b.valueMatch ?? defaultMatch(b.relation)) !== (a.valueMatch ?? defaultMatch(a.relation))) return false;
  return a.values.length === b.values.length && a.values.every((v) => b.values.includes(v));
}

/** Phần khác nhau giữa điều kiện đang có và điều kiện muốn có. Điều kiện sửa = xoá cái cũ, tạo cái mới. null = không đổi. */
export function diffRules(current: Rules, next: Rules, currencyCode: string): { matchType?: string; conditionsToDelete: string[]; conditionsToCreate: Record<string, unknown>[] } | null {
  const keep = new Set<string>();
  const create: Record<string, unknown>[] = [];
  for (const r of next.conditions) {
    const old = r.id ? current.conditions.find((c) => c.id === r.id) : undefined;
    if (old && !keep.has(old.id!) && same(old, r)) keep.add(old.id!);
    else create.push(toConditionInput(r, currencyCode));
  }
  const remove = current.conditions.map((c) => c.id!).filter((id) => !keep.has(id));
  const matchChanged = current.match !== next.match;
  if (!remove.length && !create.length && !matchChanged) return null;
  // Luôn gửi matchType khi thêm điều kiện: nguồn đang chọn tay chưa có kiểu khớp nào trên Shopify.
  return { ...(matchChanged || create.length ? { matchType: next.match } : {}), conditionsToDelete: remove, conditionsToCreate: create };
}
