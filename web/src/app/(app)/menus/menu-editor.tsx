"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ConfirmDialog } from "@/components/dialogs";
import { useUser } from "@/components/user-context";
import { api, ApiError } from "@/lib/api";
import { gidNumber, toHandle } from "@/lib/collections";
import { diffTree, toNodes, toPayload, type MenuNode } from "@/lib/menu-tree";
import { diffText, type CollectionStatuses, type MenuDetail, type MenuResponse, type MenuSaved } from "@/lib/menus";
import type { Store } from "@/lib/types";
import { MenuTreeView } from "./menu-tree-view";

type Notice = { kind: "success" | "danger" | "warning"; text: string; reload?: boolean } | null;

/** Cảnh báo lúc tạo, hiện ở trang menu vừa tạo. */
const NOTICE_KEY = "menu-notice";
const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);
const LEAVE = "Menu có thay đổi chưa lưu. Rời trang thì mất các thay đổi này.";

/** Chặn rời trang khi còn thay đổi: đóng tab, tải lại và bấm link trong ứng dụng. */
function useLeaveGuard(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const onBefore = (e: BeforeUnloadEvent) => e.preventDefault();
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element).closest?.("a[href]");
      if (!a || a.getAttribute("target") === "_blank" || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      if (window.confirm(LEAVE)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("beforeunload", onBefore);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBefore);
      document.removeEventListener("click", onClick, true);
    };
  }, [on]);
}

/** Tạo hoặc sửa một menu. Chỉ ghi lên Shopify khi bấm Lưu. */
export function MenuEditor() {
  const { storeId, id } = useParams<{ storeId: string; id?: string }>();
  const router = useRouter();
  const isAdmin = useUser().role === "ADMIN";
  const [store, setStore] = useState<Store | null>(null);
  const [current, setCurrent] = useState<MenuDetail | null>(null);
  const [canWrite, setCanWrite] = useState(!id);
  const [title, setTitle] = useState("");
  const [handle, setHandle] = useState("");
  const [items, setItems] = useState<MenuNode[]>([]);
  const [statuses, setStatuses] = useState<CollectionStatuses>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [saving, setSaving] = useState(false);
  /** Đã ghi lên Shopify nhưng chưa đọc lại được: bản đang xem đã cũ, khoá tới khi tải lại. */
  const [stale, setStale] = useState(false);
  const [confirm, setConfirm] = useState<"undo" | "delete" | null>(null);

  useEffect(() => {
    api<{ stores: Store[] }>("/stores")
      .then((r) => setStore(r.stores.find((s) => s.id === storeId) ?? null))
      .catch(() => undefined);
  }, [storeId]);

  function show(m: MenuDetail) {
    setCurrent(m);
    setTitle(m.title);
    setHandle(m.handle);
    setItems(toNodes(m.items));
  }

  useEffect(() => {
    if (!id) return;
    let alive = true;
    api<MenuResponse>(`/menus/${storeId}/${id}`)
      .then((r) => {
        if (!alive) return;
        show(r.menu);
        setStatuses(r.collections);
        setCanWrite(r.canWrite);
        const warning = sessionStorage.getItem(NOTICE_KEY);
        if (warning) setNotice({ kind: "warning", text: warning });
        sessionStorage.removeItem(NOTICE_KEY);
      })
      .catch((err) => alive && setLoadError(errText(err, "Không tải được menu")));
    return () => {
      alive = false;
    };
  }, [storeId, id]);

  const baseItems = useMemo(() => toNodes(current?.items ?? []), [current]);
  const diff = useMemo(() => diffTree(baseItems, items), [baseItems, items]);
  const finalHandle = handle || (id ? "" : toHandle(title));
  const summary = [
    diffText(diff),
    current && title.trim() !== current.title ? "đổi tên menu" : "",
    current && handle !== current.handle ? "đổi handle" : "",
  ].filter(Boolean).join(", ");
  const dirty = !stale && (!!summary || (!id && (!!title || !!handle)));
  const badHandle = !!finalHandle && finalHandle !== current?.handle && !/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(finalHandle);
  const canEdit = isAdmin && canWrite && !stale;
  const canSave = canEdit && dirty && !!title.trim() && !!finalHandle && !badHandle && !saving;
  useLeaveGuard(dirty && !saving);

  async function save() {
    setSaving(true);
    setNotice(null);
    try {
      if (!id) {
        const r = await api<MenuSaved & { id: string }>(`/menus/${storeId}`, { body: { title, handle: finalHandle, items: toPayload(items) } });
        if (r.warning) sessionStorage.setItem(NOTICE_KEY, r.warning);
        router.replace(`/menus/${storeId}/${gidNumber(r.id)}`);
        return;
      }
      const r = await api<MenuSaved>(`/menus/${storeId}/${id}`, { method: "PATCH", body: { hash: current!.hash, title, ...(current!.isDefault ? {} : { handle }), items: toPayload(items) } });
      if (r.menu) {
        show(r.menu);
        setStatuses((prev) => ({ ...prev, ...r.collections }));
        setNotice({ kind: "success", text: "Đã lưu lên Shopify" });
      } else {
        setStale(true);
        setNotice({ kind: "warning", text: r.warning ?? "Đã lưu menu", reload: true });
      }
    } catch (err) {
      setNotice({ kind: "danger", text: errText(err, "Không lưu được"), reload: err instanceof ApiError && err.status === 409 });
    }
    setSaving(false);
  }

  async function removeMenu() {
    setSaving(true);
    try {
      await api(`/menus/${storeId}/${id}`, { method: "DELETE" });
      router.replace(`/menus?store=${storeId}`);
    } catch (err) {
      setNotice({ kind: "danger", text: errText(err, "Không xoá được") });
      setConfirm(null);
      setSaving(false);
    }
  }

  function undo() {
    if (current) show(current);
    else {
      setTitle("");
      setHandle("");
      setItems([]);
    }
    setNotice(null);
    setConfirm(null);
  }

  const back = <Link href={`/menus?store=${storeId}`} className="small">← Menu</Link>;
  if (loadError) return <>{back}<div role="alert" className="alert alert-danger">{loadError}</div></>;
  if (id && !current) return <p className="muted" role="status">Đang tải…</p>;
  const disabled = !canEdit || saving;

  return (
    <>
      <div className="page-head">
        <div>
          {back}
          <h1>{current ? current.title : "Tạo menu"}</h1>
          <p className="sub">{store?.name ?? ""}</p>
        </div>
        {canEdit && (
          <div className="row">
            <button type="button" className="btn" disabled={!dirty || saving} onClick={() => setConfirm("undo")}>Hoàn tác thay đổi</button>
            <button type="button" className="btn btn-primary" disabled={!canSave} onClick={() => void save()}>{saving ? "Đang lưu…" : id ? "Lưu" : "Tạo menu"}</button>
          </div>
        )}
      </div>

      {notice && (
        <div role={notice.kind === "success" ? "status" : "alert"} className={`alert alert-${notice.kind}`}>
          <span style={{ flex: "1 1 300px" }}>{notice.text}</span>
          {notice.reload && <button type="button" className="btn btn-sm" onClick={() => window.location.reload()}>Tải lại trang</button>}
        </div>
      )}
      {!isAdmin && <div role="note" className="alert alert-info">Chỉ Admin sửa được menu.</div>}
      {isAdmin && !canWrite && <div role="note" className="alert alert-warning">App Shopify mới có quyền đọc menu. Thêm scope write_online_store_navigation để sửa.</div>}
      {canEdit && summary && <div role="status" className="alert alert-info">Chưa lưu: {summary}.</div>}

      <div className="editor">
        <div className="editor-main">
          <section className="card" aria-labelledby="m-items">
            <div className="card-head">
              <div>
                <h2 id="m-items">Các mục</h2>
                <p>Tối đa 3 cấp. Thay đổi chỉ lên store khi bấm {id ? "Lưu" : "Tạo menu"}.</p>
              </div>
            </div>
            <MenuTreeView storeId={storeId} items={items} statuses={statuses} disabled={disabled} onChange={setItems} onStatuses={(s) => setStatuses((prev) => ({ ...prev, ...s }))} />
          </section>
        </div>
        <aside className="editor-aside">
          <section className="card" aria-label="Thông tin menu" style={{ gap: 12 }}>
            <div className="field">
              <label htmlFor="m-title">Tên menu</label>
              <input id="m-title" className="input" maxLength={255} value={title} disabled={disabled} placeholder="Ví dụ: Footer menu" onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="m-handle">Handle</label>
              <input id="m-handle" className="input mono" maxLength={255} value={handle} disabled={disabled || current?.isDefault} placeholder={toHandle(title) || "footer-menu"} aria-invalid={badHandle || undefined} onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/\s+/g, "-"))} />
              <span className="hint">{current?.isDefault ? "Menu mặc định của Shopify: không đổi được handle và không xoá được." : id ? "Theme tìm menu theo handle: đổi handle thì chọn lại menu trong theme." : "Để trống thì lấy theo tên."}</span>
              {badHandle && <span className="error">Chỉ dùng chữ thường không dấu, số và dấu -</span>}
            </div>
          </section>
          {canEdit && current && !current.isDefault && <button type="button" className="btn btn-danger" disabled={saving} onClick={() => setConfirm("delete")}>Xoá menu</button>}
        </aside>
      </div>

      <ConfirmDialog open={confirm === "undo"} title="Bỏ các thay đổi chưa lưu?" confirmLabel="Hoàn tác" danger onConfirm={undo} onCancel={() => setConfirm(null)}>
        {summary ? `Sẽ bỏ: ${summary}.` : "Form trở về trống."}
      </ConfirmDialog>
      <ConfirmDialog open={confirm === "delete"} title={`Xoá menu “${current?.title ?? ""}”?`} confirmLabel="Xoá trên Shopify" danger pending={saving} onConfirm={() => void removeMenu()} onCancel={() => setConfirm(null)}>
        Menu và mọi mục bên trong bị xoá hẳn trên Shopify, không khôi phục được. Chỗ nào trên theme đang dùng menu này sẽ trống.
      </ConfirmDialog>
    </>
  );
}
