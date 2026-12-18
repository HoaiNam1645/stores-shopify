"use client";

import { useEffect, useState } from "react";
import { Modal } from "@/components/dialogs";
import { api, ApiError } from "@/lib/api";
import type { CollectionProduct, CollectionSummary } from "@/lib/collections";
import { isSafeUrl, type MenuItemType, type MenuNode, type NodeFields } from "@/lib/menu-tree";
import { EDITABLE_TYPES, FIXED_URL, statusWarnings, TYPE_LABEL, type CollectionStatuses } from "@/lib/menus";

const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

interface Props {
  storeId: string;
  /** null = thêm mục mới. */
  item: MenuNode | null;
  /** Tên mục cha khi thêm mục con. */
  parentTitle: string | null;
  onClose: () => void;
  onSubmit: (items: NodeFields[], statuses: CollectionStatuses) => void;
}

/** Thêm mục (nhiều collection hoặc sản phẩm một lần) hoặc sửa tên, đích của một mục. */
export function ItemDialog({ open, ...props }: Props & { open: boolean }) {
  const title = props.item ? "Sửa mục" : props.parentTitle ? `Thêm mục con của “${props.parentTitle}”` : "Thêm mục";
  return (
    <Modal open={open} title={title} onClose={props.onClose} wide>
      <Form {...props} />
    </Modal>
  );
}

interface Choice {
  resourceId: string;
  title: string;
  url: string | null;
  note: string;
  warnings: string[];
  status?: CollectionStatuses[string];
}

function Form({ storeId, item, onClose, onSubmit }: Props) {
  const locked = !!item && !EDITABLE_TYPES.includes(item.type);
  const [type, setType] = useState<MenuItemType>(item?.type ?? "COLLECTION");
  const [title, setTitle] = useState(item?.title ?? "");
  const [typed, setTyped] = useState(false);
  const [url, setUrl] = useState(item?.type === "HTTP" ? (item.url ?? "") : "");
  const [picked, setPicked] = useState<Choice[]>([]);

  const isResource = type === "COLLECTION" || type === "PRODUCT";
  /** Sửa mà chưa chọn đích mới: giữ đích cũ. */
  const keepTarget = !!item && item.type === type && (locked || (isResource ? !picked.length : type === "HTTP" ? url.trim() === (item.url ?? "").trim() : true));
  const badUrl = type === "HTTP" && !keepTarget && !!url.trim() && !isSafeUrl(url.trim());
  const multi = !item && isResource;
  const ready = multi ? picked.length > 0 && picked.every((p) => p.title.trim()) : !!title.trim() && (keepTarget || (isResource ? picked.length === 1 : type !== "HTTP" || (!!url.trim() && !badUrl)));

  function changeType(t: MenuItemType) {
    setType(t);
    setPicked([]);
    if (!typed && !item) setTitle(FIXED_URL[t] ? TYPE_LABEL[t] : "");
  }

  function toggle(c: Choice, on: boolean) {
    if (item) {
      setPicked([c]);
      if (!typed) setTitle(c.title);
    } else setPicked((prev) => (on ? [...prev, c] : prev.filter((x) => x.resourceId !== c.resourceId)));
  }

  function submit() {
    if (!ready) return;
    const statuses: CollectionStatuses = Object.fromEntries(picked.flatMap((p) => (p.status !== undefined ? [[p.resourceId, p.status]] : [])));
    if (multi) return onSubmit(picked.map((p) => ({ title: p.title.trim(), type, url: p.url, resourceId: p.resourceId })), statuses);
    const target = keepTarget ? { url: item!.url, resourceId: item!.resourceId } : isResource ? { url: picked[0].url, resourceId: picked[0].resourceId } : { url: type === "HTTP" ? url.trim() : FIXED_URL[type]!, resourceId: null };
    onSubmit([{ title: title.trim(), type, ...target }], statuses);
  }

  return (
    <form className="stack" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {locked ? (
        <div role="note" className="alert alert-info">Mục loại {TYPE_LABEL[item!.type]} ({item!.url ?? "không có link"}): ở đây chỉ đổi được tên, đích giữ nguyên.</div>
      ) : (
        <div className="field">
          <label htmlFor="mi-type">Trỏ tới</label>
          <select id="mi-type" className="input" value={type} onChange={(e) => changeType(e.target.value as MenuItemType)}>
            {EDITABLE_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
          </select>
        </div>
      )}

      {!locked && isResource && (
        <>
          {item && item.type === type && !picked.length && <p className="small muted">Đang trỏ tới {item.url ?? "—"}. Chọn bên dưới nếu muốn đổi.</p>}
          <ResourceList key={type} storeId={storeId} type={type} single={!!item} picked={picked} onToggle={toggle} />
        </>
      )}

      {multi &&
        picked.map((p) => (
          <div key={p.resourceId} className="field">
            <label htmlFor={`mi-${p.resourceId}`}>Tên mục cho {p.note || p.resourceId}</label>
            <input id={`mi-${p.resourceId}`} className="input" maxLength={255} value={p.title} onChange={(e) => setPicked((prev) => prev.map((x) => (x.resourceId === p.resourceId ? { ...x, title: e.target.value } : x)))} />
          </div>
        ))}

      {!multi && (
        <div className="field">
          <label htmlFor="mi-title">Tên mục</label>
          <input id="mi-title" className="input" maxLength={255} value={title} onChange={(e) => { setTitle(e.target.value); setTyped(true); }} />
        </div>
      )}
      {type === "HTTP" && !locked && (
        <div className="field">
          <label htmlFor="mi-url">Link</label>
          <input id="mi-url" className="input mono" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="/pages/about-us" aria-invalid={badUrl || undefined} aria-describedby="mi-url-hint" />
          <span id="mi-url-hint" className={badUrl ? "error" : "hint"}>Link https://… hoặc đường dẫn trong store bắt đầu bằng /</span>
        </div>
      )}

      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose}>Huỷ</button>
        <button type="submit" className="btn btn-primary" disabled={!ready}>{item ? "Xong" : multi && picked.length > 1 ? `Thêm ${picked.length} mục` : "Thêm"}</button>
      </div>
    </form>
  );
}

const fromCollection = (c: CollectionSummary): Choice => {
  const status = { title: c.title, productsCount: c.productsCount, published: c.published };
  return { resourceId: c.id, title: c.title, url: `/collections/${c.handle}`, note: c.handle, warnings: statusWarnings(status), status };
};
const fromProduct = (p: CollectionProduct): Choice => ({ resourceId: p.id, title: p.title, url: null, note: p.title, warnings: p.status === "ACTIVE" ? [] : ["Chưa Active"] });

function ResourceList({ storeId, type, single, picked, onToggle }: { storeId: string; type: "COLLECTION" | "PRODUCT"; single: boolean; picked: Choice[]; onToggle: (c: Choice, on: boolean) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; items: Choice[]; more: boolean; error: string | null } | null>(null);
  const what = type === "COLLECTION" ? "collection" : "sản phẩm";

  useEffect(() => {
    let alive = true;
    const query = encodeURIComponent(q.trim());
    const load = async () => {
      if (type === "COLLECTION") {
        const r = await api<{ collections: CollectionSummary[]; next: string | null }>(`/collections/${storeId}?q=${query}`);
        return { items: r.collections.map(fromCollection), more: !!r.next };
      }
      const r = await api<{ products: CollectionProduct[] }>(`/collections/${storeId}/product-search?q=${query}`);
      return { items: r.products.map(fromProduct), more: r.products.length >= 30 };
    };
    const t = setTimeout(
      () => {
        load()
          .then((r) => alive && setFound({ q, ...r, error: null }))
          .catch((err) => alive && setFound({ q, items: [], more: false, error: errText(err, `Không tìm được ${what}`) }));
      },
      q ? 300 : 0,
    );
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [storeId, type, q, what]);

  const fresh = found?.q === q;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <label htmlFor="mi-q" className="sr-only">Tìm {what}</label>
      <input id="mi-q" type="search" className="input" placeholder={`Tìm ${what} theo tên`} autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} />
      <div className="pick-list" role="group" aria-label={`Chọn ${what}`} style={{ minHeight: 160, maxHeight: 260 }}>
        {!fresh && <p className="small muted" style={{ padding: 10 }}>Đang tìm…</p>}
        {fresh && found.error && <p className="small" role="alert" style={{ padding: 10, color: "var(--danger)" }}>{found.error}</p>}
        {found?.items.map((c) => (
          <label key={c.resourceId} className="pick-row">
            <input type={single ? "radio" : "checkbox"} name="mi-pick" checked={picked.some((p) => p.resourceId === c.resourceId)} onChange={(e) => onToggle(c, e.target.checked)} />
            <span className="pick-text">
              <span>{c.title}</span>
              {c.url && <span className="xs muted mono">{c.url}</span>}
            </span>
            {c.warnings.map((w) => <span key={w} className="chip chip-warning">{w}</span>)}
          </label>
        ))}
        {fresh && !found.error && !found.items.length && <p className="small muted" style={{ padding: 10 }}>Không có {what} nào khớp</p>}
      </div>
      {fresh && found.more && <p className="xs muted">Còn nhiều hơn danh sách này, gõ tên để tìm.</p>}
    </div>
  );
}
