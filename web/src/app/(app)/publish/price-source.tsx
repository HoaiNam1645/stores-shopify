"use client";

import { useId } from "react";
import type { PriceRule, PriceSource } from "@/lib/ideas";

/** Ví dụ hiển thị: $37.00 qua quy tắc (giống api applyPriceRule). */
export function previewRule(price: number, rule: PriceRule): number {
  let p = rule.mode === "percent" ? price * (1 + rule.value / 100) : rule.mode === "amount" ? price + rule.value : price;
  p = Math.round(Math.max(0, p) * 100) / 100;
  if (rule.round99 && p > 0 && Math.round((p % 1) * 100) !== 99) p = Math.floor(p) + 0.99;
  return Math.round(p * 100) / 100;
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
  return (
    <fieldset className="plain-fieldset price-source" disabled={disabled}>
      <legend className="label">Giá bán</legend>
      <div className="row" style={{ gap: 16 }}>
        <label className="check">
          <input type="radio" name={`${id}-src`} checked={source === "TIKTOK"} onChange={() => onChange("TIKTOK", rule)} /> Theo TikTok (từng biến thể)
        </label>
        <label className="check">
          <input type="radio" name={`${id}-src`} checked={source === "TEMPLATE"} onChange={() => onChange("TEMPLATE", rule)} /> Theo template
        </label>
      </div>
      {source === "TIKTOK" && (
        <div className="row price-rule" style={{ gap: 8 }}>
          <label htmlFor={`${id}-mode`} className="small muted">Điều chỉnh</label>
          <select id={`${id}-mode`} className="input input-sm" style={{ width: "auto" }} value={rule.mode} onChange={(e) => onChange(source, { ...rule, mode: e.target.value as PriceRule["mode"], value: e.target.value === "none" ? 0 : rule.value })}>
            <option value="none">Giữ nguyên giá TikTok</option>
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
          {(rule.mode !== "none" || rule.round99) && <span className="xs muted">Ví dụ: ${sample.toFixed(2)} → ${adjusted.toFixed(2)}</span>}
        </div>
      )}
      <span className="hint">
        {source === "TIKTOK"
          ? "Mỗi biến thể lấy đúng giá đang bán trên TikTok (giữ chênh theo size, giá gạch nếu TikTok có). Biến thể không có giá TikTok dùng giá template."
          : "Dùng giá trong template cho mọi biến thể."}
      </span>
    </fieldset>
  );
}
