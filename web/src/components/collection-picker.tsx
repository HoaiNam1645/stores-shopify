"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { toHandle, type CollectionSummary } from "@/lib/collections";
import type { Store } from "@/lib/types";

/**
 * Chọn collection có trên store (lưu theo handle vì id khác nhau giữa các store).
 * Không truyền stores thì tự lấy danh sách store đang kết nối.
 */
export function CollectionPicker({ id, value, onChange, stores: given, disabled }: { id: string; value: string[]; onChange: (handles: string[]) => void; stores?: Store[]; disabled?: boolean }) {
  const [own, setOwn] = useState<Store[] | null>(null);
  const [storeId, setStoreId] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{ key: string; items: CollectionSummary[]; error: string | null } | null>(null);

  useEffect(() => {
    if (given) return;
    api<{ stores: Store[] }>("/stores")
      .then((r) => setOwn(r.stores.filter((s) => s.status === "CONNECTED")))
      .catch(() => setOwn([]));
  }, [given]);

  const stores = given ?? own ?? [];
  const current = stores.some((s) => s.id === storeId) ? storeId : (stores[0]?.id ?? "");
  const key = `${current}|${q.trim()}`;
  useEffect(() => {
    if (!open || !current) return;
    let alive = true;
    const t = setTimeout(
      () => {
        api<{ collections: CollectionSummary[] }>(`/collections/${current}?q=${encodeURIComponent(q.trim())}`)
          .then((r) => alive && setResult({ key, items: r.collections, error: null }))
          .catch((err) => alive && setResult({ key, items: [], error: err instanceof ApiError ? err.message : "Không tải được collection" }));
      },
      q ? 300 : 0,
    );
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [open, current, q, key]);

  const toggle = (h: string) => onChange(value.includes(h) ? value.filter((x) => x !== h) : [...value, h]);
  const items = result?.key === key ? result.items : null;
  const typed = toHandle(q);

  return (
    <div className="stack" style={{ gap: 8 }}>
      {value.length > 0 && (
        <div className="row" style={{ gap: 6 }}>
          {value.map((h) => (
            <span key={h} className="chip chip-neutral mono" style={{ height: 26, gap: 6, fontWeight: 500 }}>
              {h}
              {!disabled && (
                <button type="button" aria-label={`Bỏ collection ${h}`} onClick={() => toggle(h)} style={{ border: 0, background: "none", cursor: "pointer", padding: 0, color: "var(--text-muted)" }}>
                  ✕
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      {!disabled && (
        <div className="row" style={{ gap: 8 }}>
          <input
            id={id}
            type="search"
            className="input input-sm"
            style={{ flex: "1 1 200px" }}
            placeholder="Tìm collection trên store"
            autoComplete="off"
            value={q}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQ(e.target.value);
              setOpen(true);
            }}
          />
          {stores.length > 1 && (
            <select aria-label="Xem collection của store" className="input input-sm" style={{ width: "auto", maxWidth: 200 }} value={current} onChange={(e) => setStoreId(e.target.value)}>
              {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          {open && <button type="button" className="btn btn-sm" onClick={() => { setOpen(false); setQ(""); }}>Xong</button>}
        </div>
      )}
      {open && !disabled && (
        <div className="pick-list" role="group" aria-label="Collection trên store">
          {!current && <p className="small muted" style={{ padding: 8 }}>{given || own ? "Chưa có store nào để lấy danh sách. Gõ handle rồi bấm Thêm." : "Đang tải…"}</p>}
          {current && !items && <p className="small muted" style={{ padding: 8 }}>Đang tải…</p>}
          {items && result?.error && <p className="small" role="alert" style={{ padding: 8, color: "var(--danger)" }}>{result.error}</p>}
          {items?.map((c) => (
            <label key={c.id} className="pick-row">
              <input type="checkbox" checked={value.includes(c.handle)} onChange={() => toggle(c.handle)} />
              <span className="pick-text">
                <span>{c.title}</span>
                <span className="xs muted">
                  <span className="mono">{c.handle}</span>
                  {c.productsCount !== null && ` · ${c.productsCount} sản phẩm`}
                  {c.kind === "SMART" && " · tự động, Shopify tự xếp theo điều kiện"}
                </span>
              </span>
            </label>
          ))}
          {items && !result?.error && items.length === 0 && <p className="small muted" style={{ padding: 8 }}>{q ? "Không có collection nào khớp" : "Store chưa có collection nào"}</p>}
          {typed && !value.includes(typed) && !items?.some((c) => c.handle === typed) && (
            <button type="button" className="btn btn-sm" style={{ margin: 6, alignSelf: "flex-start" }} onClick={() => { toggle(typed); setQ(""); }}>
              Thêm handle “{typed}”
            </button>
          )}
        </div>
      )}
    </div>
  );
}
