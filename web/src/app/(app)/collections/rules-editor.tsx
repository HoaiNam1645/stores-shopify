"use client";

import { ChipsInput } from "@/components/template/inputs";
import { needsValue, RELATION_LABEL, RULE_FIELDS, type CollectionRule, type CollectionRules, type RuleField } from "@/lib/collections";

/** Điều kiện của collection tự động. Ô chữ nhận nhiều giá trị (gõ rồi Enter). */
export function RulesEditor({ value, onChange, disabled, currency }: { value: CollectionRules; onChange: (v: CollectionRules) => void; disabled?: boolean; currency: string }) {
  const set = (i: number, patch: Partial<CollectionRule>) => onChange({ ...value, conditions: value.conditions.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  return (
    <div className="stack" style={{ gap: 12 }}>
      {value.conditions.length > 1 && (
        <div className="row" role="radiogroup" aria-label="Cách kết hợp điều kiện" style={{ gap: 16 }}>
          <span className="small">Sản phẩm phải khớp:</span>
          {(["ALL", "ANY"] as const).map((m) => (
            <label key={m} className="check">
              <input type="radio" name="c-match" checked={value.match === m} disabled={disabled} onChange={() => onChange({ ...value, match: m })} />
              {m === "ALL" ? "mọi điều kiện" : "ít nhất một điều kiện"}
            </label>
          ))}
        </div>
      )}
      {value.conditions.map((c, i) => {
        const def = RULE_FIELDS[c.field];
        const n = i + 1;
        return (
          <div key={c.id ?? `new-${i}`} className="rule-row">
            <select
              aria-label={`Điều kiện ${n}: loại`}
              className="input"
              value={c.field}
              disabled={disabled}
              onChange={(e) => {
                const field = e.target.value as RuleField;
                const next = RULE_FIELDS[field];
                set(i, { field, relation: next.relations[0]!, values: next.kind === def.kind && def.kind === "text" ? c.values : [], valueMatch: null });
              }}
            >
              {(Object.keys(RULE_FIELDS) as RuleField[]).map((f) => <option key={f} value={f}>{RULE_FIELDS[f].label}</option>)}
            </select>
            <select aria-label={`Điều kiện ${n}: so sánh`} className="input" value={c.relation} disabled={disabled} onChange={(e) => set(i, { relation: e.target.value, valueMatch: null, ...(needsValue(e.target.value) ? {} : { values: [] }) })}>
              {def.relations.map((r) => <option key={r} value={r}>{RELATION_LABEL[r]}</option>)}
            </select>
            <div className="rule-value">
              {!needsValue(c.relation) ? null : def.kind === "text" ? (
                <>
                  <label className="sr-only" htmlFor={`rule-${i}`}>Điều kiện {n}: giá trị</label>
                  {disabled ? <span className="small">{c.values.join(", ")}</span> : <ChipsInput id={`rule-${i}`} values={c.values} onChange={(values) => set(i, { values })} placeholder="Gõ rồi Enter" />}
                  {c.valueMatch === "ALL" && c.values.length > 1 && ["TAGGED_WITH", "CONTAINS"].includes(c.relation) && <span className="xs muted">Phải có đủ mọi giá trị</span>}
                </>
              ) : (
                <div className="input-group">
                  <input aria-label={`Điều kiện ${n}: giá trị`} className="input" inputMode="decimal" value={c.values[0] ?? ""} disabled={disabled} onChange={(e) => set(i, { values: e.target.value.trim() ? [e.target.value.trim().replace(",", ".")] : [] })} />
                  {def.kind === "money" && <span className="addon">{currency}</span>}
                </div>
              )}
            </div>
            {!disabled && (
              <button type="button" className="icon-btn" style={{ height: 40 }} aria-label={`Bỏ điều kiện ${n}`} onClick={() => onChange({ ...value, conditions: value.conditions.filter((_, j) => j !== i) })}>✕</button>
            )}
          </div>
        );
      })}
      {!disabled && (
        <div>
          <button type="button" className="btn btn-sm" onClick={() => onChange({ ...value, conditions: [...value.conditions, { id: null, field: "TAG", relation: "TAGGED_WITH", values: [], valueMatch: null }] })}>
            + Thêm điều kiện
          </button>
        </div>
      )}
    </div>
  );
}
