"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { DataTable, type Column } from "@/components/data-table";
import { ConfirmDialog } from "@/components/dialogs";
import { RowMenu } from "@/components/row-menu";
import { useUser } from "@/components/user-context";
import { api, ApiError } from "@/lib/api";
import { gidNumber, type CollectionSummary } from "@/lib/collections";
import { timeAgo } from "@/lib/format";
import type { Store } from "@/lib/types";

const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);
type Loaded = { key: string; items: CollectionSummary[]; next: string | null; error: string | null };

export function CollectionsList() {
  const router = useRouter();
  const params = useSearchParams();
  const isAdmin = useUser().role === "ADMIN";
  const [stores, setStores] = useState<Store[] | null>(null);
  const [storesError, setStoresError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<Loaded | null>(null);
  const [more, setMore] = useState(false);
  const [notice, setNotice] = useState<{ kind: "success" | "danger"; text: string } | null>(null);
  const [deleting, setDeleting] = useState<CollectionSummary | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    api<{ stores: Store[] }>("/stores")
      .then((r) => setStores(r.stores))
      .catch((err) => setStoresError(errText(err, "Không tải được store")));
  }, []);

  const usable = (stores ?? []).filter((s) => s.status === "CONNECTED");
  const wanted = params.get("store");
  const storeId = usable.find((s) => s.id === wanted)?.id ?? usable[0]?.id ?? "";
  const key = `${storeId}|${q.trim()}|${reload}`;

  useEffect(() => {
    if (!storeId) return;
    let alive = true;
    const t = setTimeout(
      () => {
        api<{ collections: CollectionSummary[]; next: string | null }>(`/collections/${storeId}?q=${encodeURIComponent(q.trim())}`)
          .then((r) => alive && setData({ key, items: r.collections, next: r.next, error: null }))
          .catch((err) => alive && setData({ key, items: [], next: null, error: errText(err, "Không tải được collection") }));
      },
      q ? 300 : 0,
    );
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [storeId, q, key]);

  const loading = !!storeId && data?.key !== key;

  async function loadMore() {
    if (!data?.next) return;
    setMore(true);
    try {
      const r = await api<{ collections: CollectionSummary[]; next: string | null }>(`/collections/${storeId}?q=${encodeURIComponent(q.trim())}&after=${encodeURIComponent(data.next)}`);
      setData((prev) => (prev?.key === key ? { ...prev, items: [...prev.items, ...r.collections], next: r.next } : prev));
    } catch (err) {
      setNotice({ kind: "danger", text: errText(err, "Không tải thêm được") });
    } finally {
      setMore(false);
    }
  }

  async function remove() {
    if (!deleting) return;
    setPending(true);
    try {
      await api(`/collections/${storeId}/${gidNumber(deleting.id)}`, { method: "DELETE" });
      setNotice({ kind: "success", text: `Đã xoá collection ${deleting.title}` });
      setReload((n) => n + 1);
    } catch (err) {
      setNotice({ kind: "danger", text: errText(err, "Không xoá được") });
    } finally {
      setDeleting(null);
      setPending(false);
    }
  }

  const open = (c: CollectionSummary) => router.push(`/collections/${storeId}/${gidNumber(c.id)}`);
  const columns: Column<CollectionSummary>[] = [
    {
      key: "title",
      header: "Collection",
      render: (c) => (
        <div className="row" style={{ gap: 12, flexWrap: "nowrap" }}>
          {c.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- ảnh CDN Shopify
            <img src={c.imageUrl} alt="" className="sq-thumb" />
          ) : (
            <span className="sq-thumb" aria-hidden="true" />
          )}
          <span className="pick-text">
            <Link href={`/collections/${storeId}/${gidNumber(c.id)}`} onClick={(e) => e.stopPropagation()} style={{ fontWeight: 600, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis" }}>{c.title}</Link>
            <span className="xs muted mono">{c.handle}</span>
          </span>
        </div>
      ),
    },
    { key: "count", header: "Sản phẩm", width: 110, render: (c) => c.productsCount ?? "—" },
    { key: "kind", header: "Loại", width: 190, render: (c) => (c.kind === "SMART" ? `Tự động · ${c.conditionCount || 1} điều kiện` : "Chọn tay") },
    {
      key: "pub",
      header: "Online Store",
      width: 130,
      render: (c) => (c.published === null ? "—" : <span className={`chip ${c.published ? "chip-success" : "chip-neutral"}`}>{c.published ? "Đang hiện" : "Đang ẩn"}</span>),
    },
    { key: "updated", header: "Cập nhật", width: 130, muted: true, render: (c) => timeAgo(c.updatedAt) },
    ...(isAdmin
      ? [{ key: "act", header: "Thao tác", width: 64, actions: true, render: (c: CollectionSummary) => <RowMenu label={`Thao tác ${c.title}`} items={[{ label: "Sửa", onSelect: () => open(c) }, { label: "Xoá", danger: true, onSelect: () => setDeleting(c) }]} /> }]
      : []),
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Collections</h1>
          <p className="sub">Xem và sửa trực tiếp collection trên Shopify.</p>
        </div>
        {isAdmin && storeId && <Link href={`/collections/${storeId}/new`} className="btn btn-primary">+ Tạo collection</Link>}
      </div>

      {notice && (
        <div role={notice.kind === "danger" ? "alert" : "status"} className={`alert alert-${notice.kind}`}>{notice.text}</div>
      )}
      {storesError && <div role="alert" className="alert alert-danger">{storesError}</div>}

      {stores && !usable.length && (
        <div className="card empty">
          <div className="title">Chưa có store nào đang kết nối</div>
          <p className="muted">{isAdmin ? "Thêm store hoặc kiểm tra lại kết nối ở trang Store." : "Liên hệ Admin để được cấp store."}</p>
        </div>
      )}

      {storeId && (
        <>
          <div className="row">
            <label htmlFor="c-q" className="sr-only">Tìm collection</label>
            <input id="c-q" type="search" className="input" placeholder="Tìm theo tên" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: "1 1 240px", maxWidth: 360 }} />
            {usable.length > 1 && (
              <>
                <label htmlFor="c-store" className="sr-only">Store</label>
                <select id="c-store" className="input" style={{ width: "auto" }} value={storeId} onChange={(e) => router.replace(`/collections?store=${e.target.value}`)}>
                  {usable.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </>
            )}
            <button type="button" className="btn" onClick={() => setReload((n) => n + 1)} disabled={loading}>Tải lại</button>
          </div>
          {data?.error && !loading && <div role="alert" className="alert alert-danger">{data.error}</div>}
          {!data ? (
            <p className="muted" role="status">Đang tải…</p>
          ) : (
            <div aria-busy={loading} style={{ opacity: loading ? 0.6 : 1 }}>
              <DataTable label="Collection" columns={columns} rows={data.items} rowKey={(c) => c.id} onRowClick={open} empty={loading ? "Đang tải…" : q ? "Không có collection nào khớp" : "Store chưa có collection nào"} />
            </div>
          )}
          {data?.next && !loading && (
            <div><button type="button" className="btn" onClick={() => void loadMore()} disabled={more}>{more ? "Đang tải…" : "Xem thêm"}</button></div>
          )}
        </>
      )}

      <ConfirmDialog open={!!deleting} title={`Xoá collection “${deleting?.title ?? ""}”?`} confirmLabel="Xoá trên Shopify" danger pending={pending} onConfirm={() => void remove()} onCancel={() => setDeleting(null)}>
        Collection bị xoá hẳn trên Shopify, không khôi phục được. Sản phẩm bên trong không bị xoá.
      </ConfirmDialog>
    </>
  );
}
