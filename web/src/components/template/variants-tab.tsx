"use client";

import { useMemo, useRef, useState } from "react";
import { formatMoney } from "@/lib/template-ops";
import type { ComputedVariant, PreviewResult, TemplateConfig, VariantOverride } from "@/lib/template-types";
import { NumberInput } from "./inputs";

interface Props {
  config: TemplateConfig;
  preview: PreviewResult | null;
  onChange: (c: TemplateConfig) => void;
  readOnly: boolean;
  templateCode: string;
}

const PAGE = 50;
type Filter = "all" | "changed" | "disabled";

export function VariantsTab({ config, preview, onChange, readOnly, templateCode }: Props) {
  const skuRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [page, setPage] = useState(0);

  const variants = useMemo(() => preview?.analysis.variants ?? [], [preview]);
  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return variants.filter(
      (v) =>
        (!needle || v.key.toLowerCase().includes(needle) || v.sku.toLowerCase().includes(needle)) &&
        (!group || v.groupId === group) &&
        (filter === "all" ||
          (filter === "disabled" && v.disabled) ||
          (filter === "changed" && Object.values(v.overridden).some(Boolean))),
    );
  }, [variants, q, group, filter]);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE));
  const current = Math.min(page, pages - 1);
  const rows = visible.slice(current * PAGE, current * PAGE + PAGE);

  function setOverride(key: string, patch: Partial<VariantOverride>) {
    const existing = config.overrides.find((o) => o.key === key) ?? {
      key,
      disabled: false,
      price: null,
      compareAtPrice: null,
      weightGrams: null,
      sku: null,
      quantity: null,
    };
    const next = { ...existing, ...patch };
    const empty = !next.disabled && next.price === null && next.compareAtPrice === null && next.weightGrams === null && next.sku === null && next.quantity === null;
    const others = config.overrides.filter((o) => o.key !== key);
    onChange({ ...config, overrides: empty ? others : [...others, next] });
  }

  function insertToken(token: string) {
    const el = skuRef.current;
    const text = `{{${token}}}`;
    const pattern = config.sku.pattern;
    const start = el?.selectionStart ?? pattern.length;
    const end = el?.selectionEnd ?? pattern.length;
    onChange({ ...config, sku: { ...config.sku, pattern: pattern.slice(0, start) + text + pattern.slice(end) } });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + text.length, start + text.length);
    });
  }

  const track = config.defaults.trackInventory;
  const overrideCount = config.overrides.length;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <section className="card" style={{ padding: 20, gap: 12 }} aria-labelledby="sku-title">
        <div className="card-head">
          <div>
            <h3 id="sku-title">Mẫu SKU</h3>
            <p>Ghép từ mã template, mã sản phẩm, tiền tố nhóm và mã giá trị option.</p>
          </div>
        </div>
        <div className="field">
          <label htmlFor="sku-pattern">Mẫu</label>
          <input id="sku-pattern" ref={skuRef} className="input mono" value={config.sku.pattern} onChange={(e) => onChange({ ...config, sku: { ...config.sku, pattern: e.target.value } })} />
        </div>
        {!readOnly && (
          <div className="row" style={{ gap: 6 }}>
            <span className="xs muted">Chèn:</span>
            {(preview?.tokens.sku ?? []).map((t) => (
              <button key={t} type="button" className="token" onClick={() => insertToken(t)}>{`{{${t}}}`}</button>
            ))}
          </div>
        )}
        <label className="check small">
          <input type="checkbox" checked={config.sku.uppercase} onChange={(e) => onChange({ ...config, sku: { ...config.sku, uppercase: e.target.checked } })} />
          Viết hoa toàn bộ
        </label>
        <p className="xs muted">
          <code>{"{{template}}"}</code> = mã template ({templateCode || "…"}), <code>{"{{product}}"}</code> = mã sản phẩm cấp lúc đăng
          (xem trước dùng {preview?.sampleProductCode ?? "0001"}), <code>{"{{prefix}}"}</code> = tiền tố SKU của nhóm, còn lại là mã
          giá trị của từng option. Dấu - thừa khi biến trống được tự bỏ.
        </p>
      </section>

      <section className="card" style={{ padding: 20, gap: 12 }} aria-labelledby="variants-title">
        <div className="card-head">
          <div>
            <h3 id="variants-title">Danh sách biến thể ({variants.length})</h3>
            <p>Gõ vào ô để sửa riêng; xoá trống để quay lại giá tự động; bỏ tick để không tạo biến thể.</p>
          </div>
          {!readOnly && overrideCount > 0 && (
            <button type="button" className="btn btn-sm" onClick={() => onChange({ ...config, overrides: [] })}>
              Bỏ mọi sửa riêng ({overrideCount})
            </button>
          )}
        </div>

        <div className="row" style={{ gap: 8 }}>
          <label className="sr-only" htmlFor="v-search">Tìm biến thể</label>
          <input id="v-search" type="search" className="input" placeholder="Tìm theo giá trị hoặc SKU" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} style={{ flex: "1 1 220px", maxWidth: 320 }} />
          <label className="sr-only" htmlFor="v-group">Nhóm</label>
          <select id="v-group" className="input" style={{ width: "auto" }} value={group} onChange={(e) => { setGroup(e.target.value); setPage(0); }}>
            <option value="">Mọi nhóm</option>
            {config.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <label className="sr-only" htmlFor="v-filter">Lọc</label>
          <select id="v-filter" className="input" style={{ width: "auto" }} value={filter} onChange={(e) => { setFilter(e.target.value as Filter); setPage(0); }}>
            <option value="all">Tất cả</option>
            <option value="changed">Đã sửa riêng</option>
            <option value="disabled">Đã tắt</option>
          </select>
          <span className="small muted">{visible.length} / {variants.length} biến thể</span>
        </div>

        {!preview && <p className="muted">Đang tính biến thể…</p>}
        {preview && (
          <div style={{ overflowX: "auto", border: "1px solid var(--border)", borderRadius: 8 }}>
            <table className="table compact" style={{ fontSize: 13, minWidth: track ? 960 : 880, tableLayout: "fixed" }}>
              <colgroup>
                <col style={{ width: 40 }} />
                <col style={{ width: "24%" }} />
                <col style={{ width: "12%" }} />
                <col style={{ width: "28%" }} />
                <col style={{ width: "11%" }} />
                <col style={{ width: "11%" }} />
                <col style={{ width: "10%" }} />
                {track && <col style={{ width: "9%" }} />}
                <col style={{ width: 80 }} />
              </colgroup>
              <thead style={{ background: "var(--bg)" }}>
                <tr>
                  <th style={{ width: 36 }}><span className="sr-only">Bật</span></th>
                  <th>Biến thể</th>
                  <th>Nhóm</th>
                  <th>SKU</th>
                  <th>Giá</th>
                  <th>Giá gạch</th>
                  <th>Cân nặng (g)</th>
                  {track && <th>Kho</th>}
                  <th><span className="sr-only">Thao tác</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((v) => (
                  <VariantRow key={v.key} v={v} config={config} readOnly={readOnly} onOverride={(p) => setOverride(v.key, p)} />
                ))}
                {rows.length === 0 && (
                  <tr><td colSpan={track ? 9 : 8} className="muted" style={{ textAlign: "center", padding: 24 }}>Không có biến thể khớp</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {pages > 1 && (
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button type="button" className="btn btn-sm" onClick={() => setPage(current - 1)} disabled={current === 0}>← Trước</button>
            <span className="small muted">Trang {current + 1} / {pages}</span>
            <button type="button" className="btn btn-sm" onClick={() => setPage(current + 1)} disabled={current >= pages - 1}>Sau →</button>
          </div>
        )}
      </section>
    </div>
  );
}

function VariantRow({
  v,
  config,
  readOnly,
  onOverride,
}: {
  v: ComputedVariant;
  config: TemplateConfig;
  readOnly: boolean;
  onOverride: (p: Partial<VariantOverride>) => void;
}) {
  const o = config.overrides.find((x) => x.key === v.key);
  // Lấy từ config đang sửa (không chờ server tính lại) để ô tick phản hồi ngay.
  const disabled = o?.disabled ?? false;
  const changed = o !== undefined;
  const mark = (on: boolean) => (on ? { borderColor: "var(--accent)", background: "var(--accent-select)" } : undefined);
  const badCompare = v.compareAtPrice !== null && v.compareAtPrice <= v.price;
  return (
    <tr style={{ opacity: disabled ? 0.55 : 1 }}>
      <td>
        <input type="checkbox" aria-label={`Bật ${v.key}`} checked={!disabled} onChange={(e) => onOverride({ disabled: !e.target.checked })} style={{ width: 16, height: 16, margin: 0 }} />
      </td>
      <td style={{ fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textDecoration: disabled ? "line-through" : undefined }} title={v.key}>{v.key}</td>
      <td style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} className="muted" title={v.groupName}>{v.groupName}</td>
      <td>
        <input
          aria-label={`SKU ${v.key}`}
          className="input input-sm mono"
          style={mark(o?.sku != null)}
          value={o?.sku ?? ""}
          placeholder={v.sku}
          onChange={(e) => onOverride({ sku: e.target.value.trim() ? e.target.value : null })}
        />
      </td>
      <td>
        <NumberInput label={`Giá ${v.key}`} value={o?.price ?? null} nullable placeholder={formatMoney(v.price)} onChange={(p) => onOverride({ price: p })} className="input input-sm num-in" />
        {o?.price != null && <span className="sr-only">đã sửa riêng</span>}
      </td>
      <td>
        <NumberInput label={`Giá gạch ${v.key}`} value={o?.compareAtPrice ?? null} nullable placeholder={formatMoney(v.compareAtPrice)} onChange={(p) => onOverride({ compareAtPrice: p })} className="input input-sm num-in" />
        {badCompare && !disabled && <div className="xs" style={{ color: "var(--warning)" }}>≤ giá bán</div>}
      </td>
      <td>
        <NumberInput label={`Cân nặng ${v.key}`} value={o?.weightGrams ?? null} nullable step={1} placeholder={String(v.weightGrams)} onChange={(p) => onOverride({ weightGrams: p })} className="input input-sm num-in" />
      </td>
      {config.defaults.trackInventory && (
        <td>
          <NumberInput label={`Kho ${v.key}`} value={o?.quantity ?? null} nullable step={1} min={0} placeholder={String(config.defaults.stockQuantity)} onChange={(n) => onOverride({ quantity: n === null ? null : Math.max(0, n) })} className="input input-sm num-in" />
        </td>
      )}
      <td className="actions">
        {changed && !readOnly && (
          <button type="button" className="btn btn-sm" onClick={() => onOverride({ disabled: false, price: null, compareAtPrice: null, weightGrams: null, sku: null, quantity: null })}>
            Đặt lại
          </button>
        )}
      </td>
    </tr>
  );
}
