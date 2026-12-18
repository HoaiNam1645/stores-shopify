"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { DataTable, type Column } from "@/components/data-table";
import { ConfirmDialog } from "@/components/dialogs";
import { RowMenu } from "@/components/row-menu";
import { useUser } from "@/components/user-context";
import { api, ApiError } from "@/lib/api";
import { gidNumber } from "@/lib/collections";
import { SCOPE_MISSING, type MenuSummary } from "@/lib/menus";
import type { Store } from "@/lib/types";

const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);
type Loaded = { key: string; items: MenuSummary[]; canWrite: boolean; error: { text: string; scope: boolean } | null };

export function MenusList() {
  const router = useRouter();
  const params = useSearchParams();
  const isAdmin = useUser().role === "ADMIN";
  const [stores, setStores] = useState<Store[] | null>(null);
  const [storesError, setStoresError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<Loaded | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "danger"; text: string } | null>(null);
  const [deleting, setDeleting] = useState<MenuSummary | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    api<{ stores: Store[] }>("/stores")
      .then((r) => setStores(r.stores))
      .catch((err) => setStoresError(errText(err, "Không tải được store")));
  }, []);

  const usable = (stores ?? []).filter((s) => s.status === "CONNECTED");
  const wanted = params.get("store");
  const storeId = usable.find((s) => s.id === wanted)?.id ?? usable[0]?.id ?? "";
  const key = `${storeId}|${reload}`;

  useEffect(() => {
    if (!storeId) return;
    let alive = true;
    api<{ menus: MenuSummary[]; canWrite: boolean }>(`/menus/${storeId}`)
      .then((r) => alive && setData({ key, items: r.menus, canWrite: r.canWrite, error: null }))
      .catch((err) => alive && setData({ key, items: [], canWrite: false, error: { text: errText(err, "Không tải được menu"), scope: err instanceof ApiError && err.code === SCOPE_MISSING } }));
    return () => {
      alive = false;
    };
  }, [storeId, key]);

  const loading = !!storeId && data?.key !== key;
  const canEdit = isAdmin && !loading && !!data?.canWrite;

  async function remove() {
    if (!deleting) return;
    setPending(true);
    try {
      await api(`/menus/${storeId}/${gidNumber(deleting.id)}`, { method: "DELETE" });
      setNotice({ kind: "success", text: `Đã xoá menu ${deleting.title}` });
      setReload((n) => n + 1);
    } catch (err) {
      setNotice({ kind: "danger", text: errText(err, "Không xoá được") });
    } finally {
      setDeleting(null);
      setPending(false);
    }
  }

  const href = (m: MenuSummary) => `/menus/${storeId}/${gidNumber(m.id)}`;
  const columns: Column<MenuSummary>[] = [
    {
      key: "title",
      header: "Menu",
      width: 260,
      render: (m) => (
        <span className="pick-text">
          <Link href={href(m)} onClick={(e) => e.stopPropagation()} style={{ fontWeight: 600, color: "var(--text)" }}>{m.title}</Link>
          <span className="xs muted mono">{m.handle}</span>
        </span>
      ),
    },
    { key: "items", header: "Mục ngoài cùng", render: (m) => (m.topItems.length ? <span title={m.topItems.join(", ")}>{m.topItems.join(", ")}</span> : <span className="muted">Chưa có mục nào</span>) },
    { key: "kind", header: "Loại", width: 120, render: (m) => (m.isDefault ? <span className="chip chip-info">Mặc định</span> : <span className="chip chip-neutral">Tự tạo</span>) },
    ...(canEdit
      ? [
          {
            key: "act",
            header: "Thao tác",
            width: 64,
            actions: true,
            render: (m: MenuSummary) => (
              <RowMenu label={`Thao tác ${m.title}`} items={[{ label: "Sửa", onSelect: () => router.push(href(m)) }, ...(m.isDefault ? [] : [{ label: "Xoá", danger: true, onSelect: () => setDeleting(m) }])]} />
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Menu</h1>
          <p className="sub">Sửa menu điều hướng của store trên Shopify.</p>
        </div>
        {canEdit && <Link href={`/menus/${storeId}/new`} className="btn btn-primary">+ Tạo menu</Link>}
      </div>

      {notice && <div role={notice.kind === "danger" ? "alert" : "status"} className={`alert alert-${notice.kind}`}>{notice.text}</div>}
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
            {usable.length > 1 && (
              <>
                <label htmlFor="m-store" className="sr-only">Store</label>
                <select id="m-store" className="input" style={{ width: "auto" }} value={storeId} onChange={(e) => { setNotice(null); router.replace(`/menus?store=${e.target.value}`); }}>
                  {usable.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </>
            )}
            <button type="button" className="btn" onClick={() => setReload((n) => n + 1)} disabled={loading}>Tải lại</button>
          </div>
          {data?.error && !loading && (
            <div role="alert" className={`alert alert-${data.error.scope ? "warning" : "danger"}`}>
              <span style={{ flex: "1 1 300px" }}>{data.error.text}</span>
              {data.error.scope && isAdmin && <Link className="btn btn-sm" href={`/stores/${storeId}`}>Mở trang Store</Link>}
            </div>
          )}
          {!data ? (
            <p className="muted" role="status">Đang tải…</p>
          ) : (
            (loading || !data.error) && (
              <div aria-busy={loading} style={{ opacity: loading ? 0.6 : 1 }}>
                <DataTable label="Menu" columns={columns} rows={data.items} rowKey={(m) => m.id} onRowClick={(m) => router.push(href(m))} empty={loading ? "Đang tải…" : "Store chưa có menu nào"} />
              </div>
            )
          )}
        </>
      )}

      <ConfirmDialog open={!!deleting} title={`Xoá menu “${deleting?.title ?? ""}”?`} confirmLabel="Xoá trên Shopify" danger pending={pending} onConfirm={() => void remove()} onCancel={() => setDeleting(null)}>
        Menu và mọi mục bên trong bị xoá hẳn trên Shopify, không khôi phục được. Chỗ nào trên theme đang dùng menu này sẽ trống.
      </ConfirmDialog>
    </>
  );
}
