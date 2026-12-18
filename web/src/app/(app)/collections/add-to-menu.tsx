"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Modal } from "@/components/dialogs";
import { api, ApiError } from "@/lib/api";
import { gidNumber, type CollectionDetail } from "@/lib/collections";
import { add, can, flatten, newNode, toNodes, toPayload } from "@/lib/menu-tree";
import { statusWarnings, type MenuResponse, type MenuSaved, type MenuSummary } from "@/lib/menus";

const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

/** Thêm collection đang xem vào một menu của store. Ghi ngay lên Shopify, dùng chung cách chống ghi đè của màn Menu. */
export function AddToMenuDialog({ open, ...props }: { open: boolean; storeId: string; collection: CollectionDetail; onClose: () => void; onDone: (n: { kind: "success" | "warning"; text: string }) => void }) {
  return (
    <Modal open={open} title="Thêm vào menu" onClose={props.onClose}>
      <Form {...props} />
    </Modal>
  );
}

function Form({ storeId, collection, onClose, onDone }: { storeId: string; collection: CollectionDetail; onClose: () => void; onDone: (n: { kind: "success" | "warning"; text: string }) => void }) {
  const [menus, setMenus] = useState<MenuSummary[] | null>(null);
  const [menuId, setMenuId] = useState("");
  const [reload, setReload] = useState(0);
  const [detail, setDetail] = useState<{ key: string; data: MenuResponse } | null>(null);
  const [parent, setParent] = useState("");
  const [title, setTitle] = useState(collection.title);
  const [error, setError] = useState<{ text: string; reload?: boolean } | null>(null);
  const [pending, setPending] = useState(false);
  const key = `${menuId}|${reload}`;

  useEffect(() => {
    let alive = true;
    api<{ menus: MenuSummary[] }>(`/menus/${storeId}`)
      .then((r) => {
        if (!alive) return;
        setMenus(r.menus);
        setMenuId(r.menus[0]?.id ?? "");
      })
      .catch((err) => alive && setError({ text: errText(err, "Không tải được menu") }));
    return () => {
      alive = false;
    };
  }, [storeId]);

  useEffect(() => {
    if (!menuId) return;
    let alive = true;
    api<MenuResponse>(`/menus/${storeId}/${gidNumber(menuId)}`)
      .then((data) => alive && setDetail({ key, data }))
      .catch((err) => alive && setError({ text: errText(err, "Không tải được menu"), reload: true }));
    return () => {
      alive = false;
    };
  }, [storeId, menuId, key]);

  const loaded = detail?.key === key ? detail.data : null;
  const nodes = loaded ? toNodes(loaded.menu.items) : [];
  const rows = flatten(nodes);
  const already = rows.filter((r) => r.node.resourceId === collection.id).length;
  const warnings = statusWarnings(collection);

  async function submit() {
    if (!loaded) return;
    setPending(true);
    setError(null);
    try {
      const node = newNode({ title: title.trim(), type: "COLLECTION", url: `/collections/${collection.handle}`, resourceId: collection.id });
      const r = await api<MenuSaved>(`/menus/${storeId}/${gidNumber(menuId)}`, { method: "PATCH", body: { hash: loaded.menu.hash, title: loaded.menu.title, items: toPayload(add(nodes, parent || null, [node])) } });
      onDone(r.warning ? { kind: "warning", text: r.warning } : { kind: "success", text: `Đã thêm vào menu ${loaded.menu.title}` });
    } catch (err) {
      setError({ text: errText(err, "Không thêm được vào menu"), reload: err instanceof ApiError && err.status === 409 });
      setPending(false);
    }
  }

  const again = () => {
    setError(null);
    setParent("");
    setReload((n) => n + 1);
  };

  return (
    <form className="stack" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {error && (
        <div role="alert" className="alert alert-danger">
          <span style={{ flex: "1 1 240px" }}>{error.text}</span>
          {error.reload && <button type="button" className="btn btn-sm" onClick={again}>Tải lại menu</button>}
        </div>
      )}
      {!menus && !error && <p className="muted" role="status">Đang tải…</p>}
      {menus && !menus.length && <p className="muted">Store chưa có menu nào. <Link href={`/menus/${storeId}/new`}>Tạo menu</Link></p>}
      {menus && menus.length > 0 && (
        <>
          <div className="field">
            <label htmlFor="am-menu">Menu</label>
            <select id="am-menu" className="input" value={menuId} disabled={pending} onChange={(e) => { setMenuId(e.target.value); setParent(""); setError(null); }}>
              {menus.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="am-parent">Nằm trong</label>
            <select id="am-parent" className="input" value={parent} disabled={!loaded || pending} onChange={(e) => setParent(e.target.value)}>
              <option value="">{loaded ? "Cấp ngoài cùng" : "Đang tải…"}</option>
              {rows.filter(can.addChild).map((r) => <option key={r.node.key} value={r.node.key}>{"— ".repeat(r.depth - 1)}{r.node.title}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="am-title">Tên mục</label>
            <input id="am-title" className="input" maxLength={255} value={title} disabled={pending} onChange={(e) => setTitle(e.target.value)} />
          </div>
          {already > 0 && <div role="note" className="alert alert-info">Menu này đã có {already} mục trỏ tới collection này.</div>}
          {warnings.length > 0 && <div role="note" className="alert alert-warning">Collection: {warnings.join(", ")}.</div>}
        </>
      )}
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose} disabled={pending}>Huỷ</button>
        <button type="submit" className="btn btn-primary" disabled={!loaded || !title.trim() || pending}>{pending ? "Đang lưu…" : "Thêm vào menu"}</button>
      </div>
    </form>
  );
}
