"use client";

import { useId } from "react";
import type { PriceRule, PriceSource } from "@/lib/ideas";

const cents = (n: number) => Math.round(n * 100) / 100;
const up99 = (p: number, on: boolean) => (on && p > 0 && Math.round((p % 1) * 100) !== 99 ? cents(Math.floor(p) + 0.99) : p);

/** Ví dụ hiển thị: $37.00 qua quy tắc (giống api applyPriceRule / priceWithRule). */
export function previewRule(price: number, rule: PriceRule): { price: number; compare: number | null } {
  const raw = rule.mode === "percent" ? price * (1 + rule.value / 100) : rule.mode === "amount" ? price + rule.value : price;
  const p = up99(cents(Math.max(0, raw)), rule.round99);
  const c = rule.compare.mode === "multiply" ? up99(cents(p * rule.compare.factor), rule.round99) : null;
  return { price: p, compare: c !== null && c > p ? c : null };
}

/**
 * Nguồn giá khi đăng từ Ideas: giá TikTok từng biến thể (mặc định) hoặc giá template,
 * kèm quy tắc điều chỉnh tuỳ chọn (% hoặc cộng tiền, làm tròn .99).
 */
export function PriceSourceControl({
  source,
  rule,
  disabled,
  onChange,
}: {
  source: PriceSource;
  rule: PriceRule;
  disabled?: boolean;
  onChange: (source: PriceSource, rule: PriceRule) => void;
}) {
  const id = useId();
  const sample = 37;
  const adjusted = previewRule(sample, rule);
  const factorOk = rule.compare.factor > 1 && rule.compare.factor <= 5;
  return (
    <fieldset className="plain-fieldset price-source" disabled={disabled}>
      <legend className="label">Giá bán</legend>
      <div className="row" style={{ gap: 16 }}>
        <label className="check">
          <input type="radio" name={`${id}-src`} checked={source === "TIKTOK"} onChange={() => onChange("TIKTOK", rule)} /> Theo giá gốc (từng biến thể)
        </label>
        <label className="check">
          <input type="radio" name={`${id}-src`} checked={source === "TEMPLATE"} onChange={() => onChange("TEMPLATE", rule)} /> Theo template
        </label>
      </div>
      {source === "TIKTOK" && (
        <div className="row price-rule" style={{ gap: 8 }}>
          <label htmlFor={`${id}-mode`} className="small muted">Điều chỉnh</label>
          <select id={`${id}-mode`} className="input input-sm" style={{ width: "auto" }} value={rule.mode} onChange={(e) => onChange(source, { ...rule, mode: e.target.value as PriceRule["mode"], value: e.target.value === "none" ? 0 : rule.value })}>
            <option value="none">Giữ nguyên giá gốc</option>
            <option value="percent">Tăng/giảm theo %</option>
            <option value="amount">Cộng/trừ số tiền ($)</option>
          </select>
          {rule.mode !== "none" && (
            <input
              aria-label={rule.mode === "percent" ? "Phần trăm điều chỉnh" : "Số tiền điều chỉnh"}
              className="input input-sm"
              type="number"
              step={rule.mode === "percent" ? 1 : 0.5}
              min={rule.mode === "percent" ? -90 : -1000}
              max={1000}
              style={{ width: 90 }}
              value={Number.isFinite(rule.value) ? rule.value : 0}
              onChange={(e) => onChange(source, { ...rule, value: Number(e.target.value) || 0 })}
            />
          )}
          <label className="check small">
            <input type="checkbox" checked={rule.round99} onChange={(e) => onChange(source, { ...rule, round99: e.target.checked })} /> Làm tròn lên .99
          </label>
        </div>
      )}
      {source === "TIKTOK" && (
        <div className="row price-rule" style={{ gap: 8 }}>
          <label htmlFor={`${id}-cmp`} className="small muted">Giá gạch ngang</label>
          <select
            id={`${id}-cmp`}
            className="input input-sm"
            style={{ width: "auto" }}
            value={rule.compare.mode}
            onChange={(e) => onChange(source, { ...rule, compare: { ...rule.compare, mode: e.target.value as PriceRule["compare"]["mode"] } })}
          >
            <option value="multiply">Tự tính = giá bán ×</option>
            <option value="tiktok">Theo giá gạch gốc (nếu có)</option>
            <option value="none">Không dùng</option>
          </select>
          {rule.compare.mode === "multiply" && (
            <input
              aria-label="Hệ số giá gạch ngang"
              aria-invalid={!factorOk}
              className="input input-sm"
              type="number"
              step={0.05}
              min={1.05}
              max={5}
              style={{ width: 80 }}
              value={rule.compare.factor}
              onChange={(e) => onChange(source, { ...rule, compare: { ...rule.compare, factor: Number(e.target.value) || 0 } })}
            />
          )}
          {!factorOk && rule.compare.mode === "multiply" && <span className="xs text-danger">Hệ số từ 1.01 đến 5</span>}
        </div>
      )}
      {source === "TIKTOK" && (
        <span className="xs muted">
          Ví dụ giá gốc ${sample.toFixed(2)} → bán ${adjusted.price.toFixed(2)}
          {adjusted.compare !== null ? `, gạch ngang $${adjusted.compare.toFixed(2)}` : ", không có giá gạch"}
          {rule.compare.mode === "tiktok" ? " (nếu TikTok có giá gạch thì dùng)" : ""}
        </span>
      )}
      <span className="hint">
        {source === "TIKTOK"
          ? "Mỗi biến thể lấy đúng giá đang bán của sản phẩm gốc (TikTok, List Ideas; giữ chênh theo size, giá ngoại tệ quy ra USD). Biến thể không có giá gốc dùng giá template."
          : "Dùng giá trong template cho mọi biến thể."}
      </span>
    </fieldset>
  );
}
