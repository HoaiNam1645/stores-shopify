"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import type { TemplateConfig } from "@/lib/template-types";
import { CollectionPicker } from "@/components/collection-picker";
import { ChipsInput, NumberInput } from "./inputs";

interface Props {
  config: TemplateConfig;
  onChange: (c: TemplateConfig) => void;
  readOnly: boolean;
}

interface Category {
  id: string;
  name: string;
  fullName: string;
  isLeaf: boolean;
}

export function DefaultsTab({ config, onChange, readOnly }: Props) {
  const d = config.defaults;
  const set = (patch: Partial<TemplateConfig["defaults"]>) => onChange({ ...config, defaults: { ...d, ...patch } });

  return (
    <div className="stack" style={{ gap: 20 }}>
      <section className="card" style={{ padding: 20, gap: 16 }} aria-labelledby="cls-title">
        <div className="card-head">
          <div>
            <h3 id="cls-title">Phân loại</h3>
            <p>Gán sẵn cho sản phẩm khi đăng; người đăng vẫn sửa được từng sản phẩm.</p>
          </div>
        </div>
      <CategoryPicker value={d.category} onChange={(category) => set({ category })} readOnly={readOnly} />

      <div className="grid-2">
        <div className="field">
          <label htmlFor="d-type">Product type</label>
          <input id="d-type" className="input" value={d.productType} onChange={(e) => set({ productType: e.target.value })} placeholder="T-Shirt" />
        </div>
        <div className="field">
          <label htmlFor="d-vendor">Vendor</label>
          <input id="d-vendor" className="input" value={d.vendor} onChange={(e) => set({ vendor: e.target.value })} placeholder="Để trống = tên store" />
        </div>
      </div>

      <div className="field">
        <label htmlFor="d-tags">Tags</label>
        <ChipsInput id="d-tags" values={d.tags} onChange={(tags) => set({ tags })} placeholder="Gõ rồi Enter; dán nhiều tag cách nhau dấu phẩy" />
      </div>

      <div className="field">
        <label htmlFor="d-col">Collection</label>
        <CollectionPicker id="d-col" value={d.collections} onChange={(collections) => set({ collections })} disabled={readOnly} />
        <span className="hint">Khi đăng sẽ tìm collection cùng handle trên từng store. Người đăng đổi được cho từng sản phẩm.</span>
      </div>

      </section>

      <section className="card" style={{ padding: 20, gap: 16 }} aria-labelledby="sell-title">
        <div className="card-head"><div><h3 id="sell-title">Hiển thị và bán hàng</h3></div></div>
      <div className="grid-2">
        <div className="field">
          <label htmlFor="d-theme">Theme template</label>
          <div className="input-group">
            <span className="addon" style={{ borderLeft: 0, borderRight: "1px solid var(--border-input)" }}>product.</span>
            <input id="d-theme" className="input mono" value={d.themeTemplate} onChange={(e) => set({ themeTemplate: e.target.value.replace(/[^a-z0-9_-]/gi, "") })} placeholder="personalized" />
          </div>
          <span className="hint">Để trống = template mặc định của theme.</span>
        </div>
        <div className="field">
          <label htmlFor="d-status">Trạng thái mặc định khi đăng</label>
          <select id="d-status" className="input" value={d.status} onChange={(e) => set({ status: e.target.value as "DRAFT" | "ACTIVE" })}>
            <option value="DRAFT">Draft</option>
            <option value="ACTIVE">Active</option>
          </select>
        </div>
      </div>

      <div className="stack" style={{ gap: 10 }}>
        <label className="check">
          <input type="checkbox" checked={d.trackInventory} onChange={(e) => set({ trackInventory: e.target.checked })} />
          Theo dõi tồn kho
        </label>
        <span className="xs muted" style={{ marginTop: -6, marginLeft: 24 }}>Hàng in theo đơn có thể để tắt: khách luôn mua được. Bật thì số lượng dưới đây được ghi lên Shopify khi đăng.</span>
        {d.trackInventory && (
          <div className="stack" style={{ gap: 10, marginLeft: 24 }}>
            <div className="row" style={{ gap: 12 }}>
              <label htmlFor="d-stock" className="small">Số lượng mỗi biến thể</label>
              <NumberInput id="d-stock" value={d.stockQuantity} step={1} min={0} onChange={(n) => set({ stockQuantity: Math.max(0, n ?? 0) })} />
              <span className="xs muted">Số khác cho từng biến thể: nhập ở mục Biến thể và SKU.</span>
            </div>
            <label className="check">
              <input type="checkbox" checked={d.oversell} onChange={(e) => set({ oversell: e.target.checked })} />
              Vẫn bán khi hết hàng
            </label>
          </div>
        )}
        <label className="check">
          <input type="checkbox" checked={d.requiresShipping} onChange={(e) => set({ requiresShipping: e.target.checked })} />
          Cần giao hàng (hàng vật lý)
        </label>
        <label className="check">
          <input type="checkbox" checked={d.taxable} onChange={(e) => set({ taxable: e.target.checked })} />
          Tính thuế
        </label>
      </div>
      </section>
    </div>
  );
}

function CategoryPicker({
  value,
  onChange,
  readOnly,
}: {
  value: TemplateConfig["defaults"]["category"];
  onChange: (v: TemplateConfig["defaults"]["category"]) => void;
  readOnly: boolean;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Category[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (q.trim().length < 2) return;
    const handle = setTimeout(() => {
      setLoading(true);
      api<{ categories: Category[] }>(`/templates/taxonomy?q=${encodeURIComponent(q.trim())}`)
        .then((r) => {
          setResults(r.categories);
          setError(null);
        })
        .catch((err) => setError(err instanceof ApiError ? err.message : "Không tìm được danh mục"))
        .finally(() => setLoading(false));
    }, 350);
    return () => clearTimeout(handle);
  }, [q]);

  return (
    <div className="field">
      <label htmlFor="d-cat">Danh mục Shopify</label>
      {value ? (
        <div className="row" style={{ padding: "8px 12px", border: "1px solid var(--border-input)", borderRadius: 8, background: "var(--surface)" }}>
          <span style={{ flex: 1, minWidth: 0 }}>{value.name}</span>
          {!readOnly && (
            <button type="button" className="btn btn-sm" onClick={() => onChange(null)}>Đổi</button>
          )}
        </div>
      ) : (
        <>
          <input id="d-cat" type="search" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm bằng tiếng Anh: t-shirt, mug, calendar…" autoComplete="off" />
          <span className="hint">Taxonomy chuẩn của Shopify, giống nhau ở mọi store.</span>
          {error && <span className="error">{error}</span>}
          {loading && <span className="hint">Đang tìm…</span>}
          {q.trim().length >= 2 && results.length > 0 && (
            <ul style={{ listStyle: "none", margin: 0, padding: 4, border: "1px solid var(--border)", borderRadius: 8, maxHeight: 260, overflowY: "auto", background: "var(--surface)" }}>
              {results.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange({ id: c.id, name: c.fullName });
                      setQ("");
                      setResults([]);
                    }}
                    style={{ all: "unset", display: "block", width: "100%", boxSizing: "border-box", padding: "8px 10px", borderRadius: 6, cursor: "pointer", fontSize: 13 }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "var(--accent-select)")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = "")}
                  >
                    <strong>{c.name}</strong>
                    <span className="muted"> · {c.fullName}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
