"use client";

import { useEffect, useState } from "react";
import { Modal } from "@/components/dialogs";
import { api, ApiError } from "@/lib/api";
import type { CollectionProduct } from "@/lib/collections";

const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);
const STATUS: Record<string, string> = { ACTIVE: "Active", DRAFT: "Draft", ARCHIVED: "Lưu trữ", UNLISTED: "Ẩn khỏi tìm kiếm" };

function Thumb({ url }: { url: string | null }) {
  // eslint-disable-next-line @next/next/no-img-element -- ảnh CDN Shopify
  return url ? <img src={url} alt="" className="sq-thumb" /> : <span className="sq-thumb" aria-hidden="true" />;
}

/** Hộp tìm và tick sản phẩm trên store. */
export function ProductPickerDialog({ open, storeId, existing, onClose, onPick }: { open: boolean; storeId: string; existing: Set<string>; onClose: () => void; onPick: (p: CollectionProduct[]) => Promise<void> | void }) {
  return (
    <Modal open={open} title="Thêm sản phẩm" onClose={onClose} wide>
      <Picker storeId={storeId} existing={existing} onClose={onClose} onPick={onPick} />
    </Modal>
  );
}

function Picker({ storeId, existing, onClose, onPick }: { storeId: string; existing: Set<string>; onClose: () => void; onPick: (p: CollectionProduct[]) => Promise<void> | void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; items: CollectionProduct[]; error: string | null } | null>(null);
  const [picked, setPicked] = useState<CollectionProduct[]>([]);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let alive = true;
    const t = setTimeout(
      () => {
        api<{ products: CollectionProduct[] }>(`/collections/${storeId}/product-search?q=${encodeURIComponent(q.trim())}`)
          .then((r) => alive && setFound({ q, items: r.products, error: null }))
          .catch((err) => alive && setFound({ q, items: [], error: errText(err, "Không tìm được sản phẩm") }));
      },
      q ? 300 : 0,
    );
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [storeId, q]);

  return (
    <>
      <label htmlFor="pp-q" className="sr-only">Tìm sản phẩm</label>
      <input id="pp-q" type="search" className="input" placeholder="Tìm theo tên sản phẩm" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      <div className="pick-list" style={{ minHeight: 200 }}>
        {(!found || found.q !== q) && <p className="small muted" style={{ padding: 10 }}>Đang tìm…</p>}
        {found?.error && <p className="small" role="alert" style={{ padding: 10, color: "var(--danger)" }}>{found.error}</p>}
        {found?.items.map((p) => {
          const inside = existing.has(p.id);
          return (
            <label key={p.id} className="pick-row" style={inside ? { opacity: 0.55, cursor: "default" } : undefined}>
              <input type="checkbox" disabled={inside} checked={inside || picked.some((x) => x.id === p.id)} onChange={(e) => setPicked((prev) => (e.target.checked ? [...prev, p] : prev.filter((x) => x.id !== p.id)))} />
              <Thumb url={p.imageUrl} />
              <span className="pick-text">
                <span>{p.title}</span>
                <span className="xs muted">{STATUS[p.status] ?? p.status}{inside ? " · đã có trong collection" : ""}</span>
              </span>
            </label>
          );
        })}
        {found && found.q === q && !found.error && !found.items.length && <p className="small muted" style={{ padding: 10 }}>Không có sản phẩm nào khớp</p>}
      </div>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose} disabled={pending}>Huỷ</button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!picked.length || pending}
          onClick={async () => {
            setPending(true);
            await onPick(picked);
            setPending(false);
          }}
        >
          {pending ? "Đang thêm…" : `Thêm ${picked.length || ""} sản phẩm`.replace("  ", " ")}
        </button>
      </div>
    </>
  );
}

export function ProductRows({ products, onRemove, disabled }: { products: CollectionProduct[]; onRemove?: (p: CollectionProduct) => void; disabled?: boolean }) {
  return (
    <ul className="pick-list" style={{ listStyle: "none", margin: 0, padding: 0, maxHeight: 520 }} aria-label="Sản phẩm trong collection">
      {products.map((p) => (
        <li key={p.id} className="pick-row" style={{ cursor: "default" }}>
          <Thumb url={p.imageUrl} />
          <span className="pick-text"><span title={p.title}>{p.title}</span></span>
          <span className={`chip ${p.status === "ACTIVE" ? "chip-success" : "chip-neutral"}`}>{STATUS[p.status] ?? p.status}</span>
          {onRemove && <button type="button" className="btn btn-sm" disabled={disabled} aria-label={`Gỡ ${p.title}`} onClick={() => onRemove(p)}>Gỡ</button>}
        </li>
      ))}
    </ul>
  );
}

/** Sản phẩm của collection đã có: thêm, gỡ ghi thẳng lên Shopify. */
export function CollectionProducts({ storeId, id, smart, canEdit, onNotice }: { storeId: string; id: string; smart: boolean; canEdit: boolean; onNotice: (n: { kind: "success" | "danger"; text: string }) => void }) {
  const [data, setData] = useState<{ items: CollectionProduct[]; next: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const base = `/collections/${storeId}/${id}/products`;

  useEffect(() => {
    let alive = true;
    api<{ products: CollectionProduct[]; next: string | null }>(base)
      .then((r) => alive && setData({ items: r.products, next: r.next }))
      .catch((err) => alive && setError(errText(err, "Không tải được sản phẩm")));
    return () => {
      alive = false;
    };
  }, [base]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      onNotice({ kind: "danger", text: errText(err, "Không cập nhật được sản phẩm") });
    } finally {
      setBusy(false);
    }
  }

  const add = (list: CollectionProduct[]) =>
    run(async () => {
      await api(base, { body: { productIds: list.map((p) => p.id) } });
      // Shopify xếp lại danh sách chậm vài giây: cập nhật tại chỗ thay vì đọc lại ngay.
      setData((prev) => ({ items: [...list, ...(prev?.items ?? [])], next: prev?.next ?? null }));
      onNotice({ kind: "success", text: `Đã thêm ${list.length} sản phẩm` });
      setOpen(false);
    });
  const remove = (p: CollectionProduct) =>
    run(async () => {
      await api(`${base}/remove`, { body: { productIds: [p.id] } });
      setData((prev) => prev && { ...prev, items: prev.items.filter((x) => x.id !== p.id) });
      onNotice({ kind: "success", text: `Đã gỡ ${p.title}` });
    });
  const more = () =>
    run(async () => {
      const r = await api<{ products: CollectionProduct[]; next: string | null }>(`${base}?after=${encodeURIComponent(data!.next!)}`);
      setData((prev) => ({ items: [...prev!.items, ...r.products.filter((p) => !prev!.items.some((x) => x.id === p.id))], next: r.next }));
    });

  return (
    <section className="card" aria-labelledby="c-products">
      <div className="card-head">
        <div>
          <h2 id="c-products">Sản phẩm</h2>
          <p>{smart ? "Shopify tự xếp sản phẩm khớp điều kiện. Sản phẩm bạn gỡ sẽ bị loại trừ, không tự vào lại cho tới khi bạn thêm lại." : "Thêm hoặc gỡ có hiệu lực ngay trên Shopify."}</p>
        </div>
        {canEdit && <button type="button" className="btn" onClick={() => setOpen(true)} disabled={busy || !data}>Thêm sản phẩm</button>}
      </div>
      {error && <p role="alert" className="small" style={{ color: "var(--danger)" }}>{error}</p>}
      {!data && !error && <p className="muted" role="status">Đang tải…</p>}
      {data && (data.items.length ? <ProductRows products={data.items} onRemove={canEdit ? (p) => void remove(p) : undefined} disabled={busy} /> : <p className="muted">Chưa có sản phẩm nào.</p>)}
      {data?.next && <div><button type="button" className="btn btn-sm" onClick={() => void more()} disabled={busy}>Xem thêm</button></div>}
      <ProductPickerDialog open={open} storeId={storeId} existing={new Set(data?.items.map((p) => p.id))} onClose={() => setOpen(false)} onPick={add} />
    </section>
  );
}
