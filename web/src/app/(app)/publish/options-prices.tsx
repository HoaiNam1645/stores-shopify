"use client";

import { useMemo, useState } from "react";
import { money, type Preview, type PreviewVariant, type VariantChoice } from "@/lib/listing-types";

const PAGE = 50;

function parseMoney(s: string): number | null | "invalid" {
  const t = s.trim().replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000) return "invalid";
  return Math.round(n * 100) / 100;
}

function parseQty(s: string): number | null | "invalid" {
  const t = s.trim();
  if (!t) return null;
  return /^\d{1,7}$/.test(t) && Number(t) <= 1_000_000 ? Number(t) : "invalid";
}

/** Ô giá: sửa tự do, ghi khi rời ô hoặc Enter; trống = theo template. */
function PriceCell({ label, value, placeholder, changed, onCommit, disabled, qty }: { qty?: boolean; label: string; value: number | null; placeholder: string; changed: boolean; onCommit: (v: number | null) => void; disabled?: boolean }) {
  const [error, setError] = useState(false);
  return (
    <input
      key={String(value)}
      aria-label={label}
      aria-invalid={error || undefined}
      className={`input input-sm num-in${changed ? " own" : ""}${error ? " bad" : ""}`}
      inputMode={qty ? "numeric" : "decimal"}
      defaultValue={value === null ? "" : qty ? String(value) : money(value)}
      placeholder={placeholder}
      disabled={disabled}
      onBlur={(e) => {
        const v = qty ? parseQty(e.target.value) : parseMoney(e.target.value);
        if (v === "invalid") return setError(true);
        setError(false);
        if (v !== value) onCommit(v);
      }}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

export function OptionsPrices({
  preview,
  excluded,
  choices,
  onToggleValue,
  onVariant,
  onBulk,
  onReset,
  disabled,
}: {
  preview: Preview;
  excluded: Record<string, string[]>;
  choices: VariantChoice[];
  onToggleValue: (optionKey: string, value: string) => void;
  onVariant: (key: string, patch: Partial<Omit<VariantChoice, "key">>) => void;
  onBulk: (keys: string[], patch: Partial<Omit<VariantChoice, "key">>) => void;
  onReset: () => void;
  disabled?: boolean;
}) {
  const first = preview.options[0]!;
  const firstValues = first.values.filter((v) => !v.excluded).map((v) => v.value);
  const useTabs = preview.options.length > 1 && firstValues.length > 1 && firstValues.length <= 10;
  const [tab, setTab] = useState<string>("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const [bulk, setBulk] = useState({ price: "", compare: "", qty: "" });
  const [bulkError, setBulkError] = useState<string | null>(null);

  const own = useMemo(() => new Map(choices.map((c) => [c.key, c])), [choices]);
  const listed = preview.variants.filter((v) => !v.excluded && !v.templateDisabled);
  const activeTab = useTabs && firstValues.includes(tab) ? tab : useTabs ? firstValues[0]! : "";
  const needle = q.trim().toLowerCase();
  const rows = listed.filter((v) => (!activeTab || v.values[0] === activeTab) && (!needle || v.key.toLowerCase().includes(needle) || v.sku.toLowerCase().includes(needle)));
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const current = Math.min(page, pages - 1);
  const shown = rows.slice(current * PAGE, current * PAGE + PAGE);
  const changedCount = choices.filter((c) => c.price !== null || c.compareAtPrice !== null || c.quantity !== null || c.disabled).length;
  const track = preview.inventory.track;
  const templateOff = preview.variants.filter((v) => v.templateDisabled && !v.excluded).length;
  const label = (v: PreviewVariant) => (activeTab ? v.values.slice(1).join(" / ") : v.key) || v.key;

  function applyBulk() {
    const price = parseMoney(bulk.price);
    const compare = parseMoney(bulk.compare);
    if (price === "invalid" || compare === "invalid") return setBulkError("Giá không hợp lệ");
    const quantity = track ? parseQty(bulk.qty) : null;
    if (quantity === "invalid") return setBulkError("Số lượng kho phải là số nguyên từ 0 đến 1.000.000");
    if (price === null && compare === null && quantity === null) return setBulkError(track ? "Nhập giá, giá gạch ngang hoặc số lượng kho" : "Nhập giá hoặc giá gạch ngang");
    setBulkError(null);
    onBulk(rows.map((r) => r.key), { ...(price !== null ? { price } : {}), ...(compare !== null ? { compareAtPrice: compare } : {}), ...(quantity !== null ? { quantity } : {}) });
    setBulk({ price: "", compare: "", qty: "" });
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="stack" style={{ gap: 12 }}>
        {preview.options.map((o) => {
          const on = o.values.filter((v) => !v.excluded).length;
          return (
            <fieldset key={o.key} className="opt-row" disabled={disabled}>
              <legend className="opt-legend">
                <span>{o.name}</span>
                <span className={`xs ${on === 0 ? "" : "muted"}`} style={on === 0 ? { color: "var(--danger)" } : undefined}>{on} / {o.values.length}</span>
              </legend>
              <div className="row" style={{ gap: 6 }}>
                {o.values.map((v) => (
                  <button
                    key={v.value}
                    type="button"
                    className="toggle-chip"
                    aria-pressed={!v.excluded}
                    onClick={() => onToggleValue(o.key, v.value)}
                    title={v.excluded ? "Bấm để đăng giá trị này" : "Bấm để không đăng giá trị này"}
                  >
                    {v.swatch && <span className="swatch" style={{ background: v.swatch }} aria-hidden="true" />}
                    {v.value}
                  </button>
                ))}
              </div>
            </fieldset>
          );
        })}
        {Object.values(excluded).some((v) => v.length) && <p className="xs muted">Giá trị bị tắt sẽ không có trên Shopify; khi sửa sản phẩm đã đăng, biến thể của chúng bị xoá khỏi store.</p>}
      </div>

      <div className="panel" style={{ gap: 12 }}>
        <div className="card-head">
          <div>
            <h3>{track ? "Giá và kho riêng cho sản phẩm này" : "Giá riêng cho sản phẩm này"}</h3>
            <p>
              Để trống = theo template. Giá gạch ngang nhập 0 = không có giá gạch ngang. {track && "Cột Kho để trống = số lượng chung ở mục Kho. "}Ô viền xanh là đã sửa.
              {templateOff > 0 && ` ${templateOff} biến thể tắt sẵn trong template không hiện ở đây.`}
            </p>
          </div>
          <button type="button" className="btn btn-sm" onClick={onReset} disabled={disabled || changedCount === 0}>
            Đặt lại theo template{changedCount ? ` (${changedCount})` : ""}
          </button>
        </div>

        {useTabs && (
          <div className="tabs wrap-tabs" role="tablist" aria-label={first.name}>
            {firstValues.map((v) => (
              <button key={v} type="button" role="tab" className="tab" aria-selected={activeTab === v} onClick={() => { setTab(v); setPage(0); }}>
                {v}
                <span className="xs muted" style={{ marginLeft: 6 }}>{listed.filter((x) => x.values[0] === v).length}</span>
              </button>
            ))}
          </div>
        )}

        <div className="row" style={{ alignItems: "flex-end" }}>
          <div className="field" style={{ flex: "1 1 200px" }}>
            <label htmlFor="vq" className="sr-only">Tìm biến thể</label>
            <input id="vq" type="search" className="input input-sm" placeholder="Tìm biến thể hoặc SKU" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
          </div>
          <div className="row bulk" style={{ gap: 6 }}>
            <label className="sr-only" htmlFor="bulk-price">Giá cho các biến thể đang hiện</label>
            <input id="bulk-price" className="input input-sm num-in w-num" inputMode="decimal" placeholder="Giá" value={bulk.price} onChange={(e) => setBulk({ ...bulk, price: e.target.value })} disabled={disabled} />
            <label className="sr-only" htmlFor="bulk-compare">Giá gạch ngang cho các biến thể đang hiện</label>
            <input id="bulk-compare" className="input input-sm num-in w-num" inputMode="decimal" placeholder="Giá gạch" value={bulk.compare} onChange={(e) => setBulk({ ...bulk, compare: e.target.value })} disabled={disabled} />
            {track && (
              <>
                <label className="sr-only" htmlFor="bulk-qty">Số lượng kho cho các biến thể đang hiện</label>
                <input id="bulk-qty" className="input input-sm num-in w-num" inputMode="numeric" placeholder="Kho" value={bulk.qty} onChange={(e) => setBulk({ ...bulk, qty: e.target.value })} disabled={disabled} />
              </>
            )}
            <button type="button" className="btn btn-sm" onClick={applyBulk} disabled={disabled || rows.length === 0}>Áp dụng cho {rows.length}</button>
          </div>
        </div>
        {bulkError && <p className="xs" role="alert" style={{ color: "var(--danger)" }}>{bulkError}</p>}

        <div className="table-scroll">
          <table className={`table compact price-table${track ? " with-stock" : ""}`} aria-label="Giá riêng theo biến thể">
            <colgroup>
              <col style={{ width: 44 }} />
              <col />
              <col style={{ width: "26%" }} />
              <col style={{ width: 100 }} />
              <col style={{ width: 120 }} />
              <col style={{ width: 120 }} />
              {track && <col style={{ width: 100 }} />}
            </colgroup>
            <thead>
              <tr>
                <th><span className="sr-only">Đăng</span></th>
                <th>Biến thể</th>
                <th>SKU</th>
                <th className="num">Giá template</th>
                <th className="num">Giá sản phẩm này</th>
                <th className="num">Giá gạch ngang</th>
                {track && <th className="num">Kho</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((v) => {
                const c = own.get(v.key);
                return (
                  <tr key={v.key} className={v.disabled ? "off" : undefined}>
                    <td>
                      <input type="checkbox" aria-label={`Đăng ${v.key}`} checked={!v.disabled} onChange={(e) => onVariant(v.key, { disabled: !e.target.checked })} disabled={disabled} />
                    </td>
                    <td><span className="cell-text" title={v.key}>{label(v)}</span></td>
                    <td><span className="cell-text mono muted" title={v.sku}>{v.sku || "—"}</span></td>
                    <td className="num muted">{money(v.templatePrice)}</td>
                    <td>
                      <PriceCell label={`Giá ${v.key}`} value={c?.price ?? null} placeholder={money(v.templatePrice)} changed={c?.price != null} onCommit={(p) => onVariant(v.key, { price: p })} disabled={disabled || v.disabled} />
                    </td>
                    <td>
                      <PriceCell
                        label={`Giá gạch ngang ${v.key}`}
                        value={c?.compareAtPrice ?? null}
                        placeholder={v.templateCompareAtPrice === null ? "—" : money(v.templateCompareAtPrice)}
                        changed={c?.compareAtPrice != null}
                        onCommit={(p) => onVariant(v.key, { compareAtPrice: p })}
                        disabled={disabled || v.disabled}
                      />
                    </td>
                    {track && (
                      <td>
                        <PriceCell qty label={`Kho ${v.key}`} value={c?.quantity ?? null} placeholder={String(v.templateQuantity ?? 0)} changed={c?.quantity != null} onCommit={(n) => onVariant(v.key, { quantity: n })} disabled={disabled || v.disabled} />
                      </td>
                    )}
                  </tr>
                );
              })}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={track ? 7 : 6} className="muted" style={{ textAlign: "center", padding: 20 }}>Không có biến thể nào khớp</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span className="xs muted">{current * PAGE + 1}–{Math.min(rows.length, (current + 1) * PAGE)} / {rows.length} biến thể</span>
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn btn-sm" onClick={() => setPage(current - 1)} disabled={current === 0}>Trước</button>
              <button type="button" className="btn btn-sm" onClick={() => setPage(current + 1)} disabled={current >= pages - 1}>Sau</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
