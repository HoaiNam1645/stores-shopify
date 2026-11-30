import {
  RESERVED_KEYS,
  VARIANT_SEPARATOR,
  type Match,
  type PersonalizationField,
  type TemplateConfig,
  type VariantGroup,
} from "./template-types";

/** Các thao tác sửa config giữ cho mọi tham chiếu (nhóm, phụ phí, sửa riêng, form, SKU, nội dung) luôn khớp. */

export function newId(): string {
  return crypto.randomUUID().slice(0, 8);
}

export function stripDiacritics(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D");
}

/** "Màu sắc" → "mau_sac"; tránh trùng biến hệ thống và mã đã có. */
export function suggestOptionKey(name: string, taken: string[]): string {
  let base = stripDiacritics(name).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (!/^[a-z]/.test(base)) base = `opt_${base}`.replace(/_+$/, "");
  base = base.slice(0, 26) || "opt";
  if (RESERVED_KEYS.includes(base)) base = `${base}_opt`;
  let key = base;
  for (let n = 2; taken.includes(key); n++) key = `${base}_${n}`;
  return key;
}

function mapMatches(config: TemplateConfig, fn: (m: Match) => Match): TemplateConfig {
  return {
    ...config,
    groups: config.groups.map((g) => ({ ...g, match: fn(g.match) })),
    surcharges: config.surcharges.map((s) => ({ ...s, match: fn(s.match) })),
  };
}

function replaceToken(text: string, from: string, to: string): string {
  return text.replace(new RegExp(`\\{\\{\\s*${from}\\s*\\}\\}`, "g"), `{{${to}}}`);
}

export function renameOptionKey(config: TemplateConfig, from: string, to: string): TemplateConfig {
  if (from === to) return config;
  let c = mapMatches(config, (m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k === from ? to : k, v])));
  c = {
    ...c,
    options: c.options.map((o) => (o.key === from ? { ...o, key: to } : o)),
    sku: { ...c.sku, pattern: replaceToken(c.sku.pattern, from, to) },
    content: Object.fromEntries(Object.entries(c.content).map(([k, v]) => [k, replaceToken(v, from, to)])) as TemplateConfig["content"],
    personalization: {
      ...c.personalization,
      fields: c.personalization.fields.map((f) =>
        f.showWhen?.optionKey === from ? { ...f, showWhen: { ...f.showWhen, optionKey: to } } : f,
      ),
    },
  };
  return c;
}

export function renameValue(config: TemplateConfig, optionKey: string, from: string, to: string): TemplateConfig {
  if (from === to) return config;
  const idx = config.options.findIndex((o) => o.key === optionKey);
  let c = mapMatches(config, (m) => (m[optionKey] ? { ...m, [optionKey]: m[optionKey].map((v) => (v === from ? to : v)) } : m));
  c = {
    ...c,
    options: c.options.map((o) =>
      o.key === optionKey ? { ...o, values: o.values.map((v) => (v.value === from ? { ...v, value: to } : v)) } : o,
    ),
    overrides: c.overrides.map((o) => {
      const parts = o.key.split(VARIANT_SEPARATOR);
      if (parts[idx] !== from) return o;
      parts[idx] = to;
      return { ...o, key: parts.join(VARIANT_SEPARATOR) };
    }),
    personalization: {
      ...c.personalization,
      fields: c.personalization.fields.map((f) =>
        f.showWhen?.optionKey === optionKey ? { ...f, showWhen: { ...f.showWhen, values: f.showWhen.values.map((v) => (v === from ? to : v)) } } : f,
      ),
    },
  };
  return c;
}

export function removeValue(config: TemplateConfig, optionKey: string, value: string): TemplateConfig {
  const idx = config.options.findIndex((o) => o.key === optionKey);
  const c = mapMatches(config, (m) => (m[optionKey] ? { ...m, [optionKey]: m[optionKey].filter((v) => v !== value) } : m));
  return {
    ...c,
    options: c.options.map((o) => (o.key === optionKey ? { ...o, values: o.values.filter((v) => v.value !== value) } : o)),
    overrides: c.overrides.filter((o) => o.key.split(VARIANT_SEPARATOR)[idx] !== value),
    personalization: {
      ...c.personalization,
      fields: c.personalization.fields.map((f) => {
        if (f.showWhen?.optionKey !== optionKey) return f;
        const values = f.showWhen.values.filter((v) => v !== value);
        return { ...f, showWhen: values.length ? { ...f.showWhen, values } : null };
      }),
    },
  };
}

/** Thêm/bớt/đổi thứ tự option làm khoá biến thể thay đổi: các chỉnh sửa riêng cũ bị bỏ. */
export function removeOption(config: TemplateConfig, optionKey: string): TemplateConfig {
  const c = mapMatches(config, (m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== optionKey)));
  return {
    ...c,
    options: c.options.filter((o) => o.key !== optionKey),
    overrides: [],
    personalization: {
      ...c.personalization,
      fields: c.personalization.fields.map((f) => (f.showWhen?.optionKey === optionKey ? { ...f, showWhen: null } : f)),
    },
  };
}

export function moveItem<T>(list: T[], index: number, delta: number): T[] {
  const to = index + delta;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(to, 0, item!);
  return next;
}

export function newGroup(config: TemplateConfig): VariantGroup {
  const last = config.groups[config.groups.length - 1];
  return {
    id: newId(),
    name: `Nhóm ${config.groups.length + 1}`,
    enabled: true,
    match: {},
    price: last?.price ?? 0,
    compareAtPrice: last?.compareAtPrice ?? null,
    cost: last?.cost ?? null,
    weightGrams: last?.weightGrams ?? 0,
    skuPrefix: "",
  };
}

export function newField(type: PersonalizationField["type"]): PersonalizationField {
  const labels: Record<PersonalizationField["type"], string> = {
    text: "Chữ in",
    textarea: "Lời nhắn",
    number: "Số",
    date: "Ngày",
    select: "Lựa chọn",
    radio: "Chọn một",
    checkbox: "Đồng ý",
    image: "Ảnh của bạn",
  };
  return {
    id: newId(),
    label: labels[type],
    type,
    required: false,
    placeholder: "",
    helpText: "",
    maxLength: type === "text" ? 30 : null,
    min: null,
    max: null,
    choices: type === "select" || type === "radio" ? ["Lựa chọn 1", "Lựa chọn 2"] : [],
    minFiles: 1,
    maxFiles: 1,
    maxFileMb: 10,
    accept: ["jpg", "png"],
    showWhen: null,
  };
}

export function describeMatch(config: TemplateConfig, match: Match): string {
  const parts = config.options
    .filter((o) => match[o.key]?.length)
    .map((o) => `${o.name}: ${match[o.key]!.join(", ")}`);
  return parts.length ? parts.join(" · ") : "Mọi biến thể";
}

export function formatMoney(n: number | null | undefined): string {
  return n === null || n === undefined ? "—" : n.toFixed(2);
}

export function priceRange(min: number | null, max: number | null): string {
  if (min === null || max === null) return "—";
  return min === max ? formatMoney(min) : `${formatMoney(min)} – ${formatMoney(max)}`;
}
