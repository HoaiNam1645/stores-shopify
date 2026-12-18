"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/dialogs";
import { useUser } from "@/components/user-context";
import { api, ApiError } from "@/lib/api";
import { gidNumber, needsValue, SORT_ORDERS, toHandle, type CollectionDetail, type CollectionProduct, type CollectionRules } from "@/lib/collections";
import type { Store } from "@/lib/types";
import { uploadFile } from "../publish/images-section";
import { AddToMenuDialog } from "./add-to-menu";
import { CollectionProducts, ProductPickerDialog, ProductRows } from "./collection-products";
import { RulesEditor } from "./rules-editor";

type Notice = { kind: "success" | "danger" | "warning"; text: string } | null;
interface Form {
  title: string;
  handle: string;
  descriptionHtml: string;
  seoTitle: string;
  seoDescription: string;
  sortOrder: string;
  published: boolean;
  rules: CollectionRules;
}

/** Cảnh báo lúc tạo, hiện ở trang collection vừa tạo. */
const NOTICE_KEY = "collection-notice";
const EMPTY: Form = { title: "", handle: "", descriptionHtml: "", seoTitle: "", seoDescription: "", sortOrder: "BEST_SELLING", published: true, rules: { match: "ALL", conditions: [] } };
const formOf = (c: CollectionDetail): Form => ({
  title: c.title,
  handle: c.handle,
  descriptionHtml: c.descriptionHtml,
  seoTitle: c.seoTitle,
  seoDescription: c.seoDescription,
  sortOrder: c.sortOrder,
  published: c.published ?? false,
  rules: c.rules,
});
const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

/** Tạo hoặc sửa một collection trên Shopify. Khi sửa chỉ gửi phần đã đổi. */
export function CollectionEditor() {
  const { storeId, id } = useParams<{ storeId: string; id?: string }>();
  const router = useRouter();
  const canEdit = useUser().role === "ADMIN";
  const [store, setStore] = useState<Store | null>(null);
  const [current, setCurrent] = useState<CollectionDetail | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [saving, setSaving] = useState(false);
  /** undefined = giữ ảnh đang có; null = bỏ ảnh. */
  const [image, setImage] = useState<{ id: string; url: string } | null | undefined>(undefined);
  const [uploading, setUploading] = useState(false);
  const [picked, setPicked] = useState<CollectionProduct[]>([]);
  const [pickOpen, setPickOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<{ stores: Store[] }>("/stores")
      .then((r) => setStore(r.stores.find((s) => s.id === storeId) ?? null))
      .catch(() => undefined);
  }, [storeId]);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    api<{ collection: CollectionDetail }>(`/collections/${storeId}/${id}`)
      .then((r) => {
        if (!alive) return;
        setCurrent(r.collection);
        setForm(formOf(r.collection));
        const warning = sessionStorage.getItem(NOTICE_KEY);
        if (warning) setNotice({ kind: "warning", text: warning });
        sessionStorage.removeItem(NOTICE_KEY);
      })
      .catch((err) => alive && setLoadError(errText(err, "Không tải được collection")));
    return () => {
      alive = false;
    };
  }, [storeId, id]);

  const base = current ? formOf(current) : EMPTY;
  const changed = (Object.keys(form) as (keyof Form)[]).filter((k) => JSON.stringify(form[k]) !== JSON.stringify(base[k]));
  const dirty = changed.length > 0 || image !== undefined || picked.length > 0;
  const incomplete = changed.includes("rules") && form.rules.conditions.some((c) => needsValue(c.relation) && !c.values.length);
  const badHandle = !!form.handle && !/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(form.handle) && form.handle !== base.handle;
  const canSave = canEdit && dirty && !!form.title.trim() && (!id || !!form.handle) && !incomplete && !badHandle && !uploading && !saving;
  const set = (patch: Partial<Form>) => setForm((prev) => ({ ...prev, ...patch }));

  useEffect(() => {
    if (!dirty || saving) return;
    const onBefore = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBefore);
    return () => window.removeEventListener("beforeunload", onBefore);
  }, [dirty, saving]);

  async function save() {
    setSaving(true);
    setNotice(null);
    const imagePart = image === undefined ? {} : { imageUploadId: image?.id ?? null };
    try {
      if (id) {
        const r = await api<{ collection: CollectionDetail; warning: string | null }>(`/collections/${storeId}/${id}`, { method: "PATCH", body: { ...Object.fromEntries(changed.map((k) => [k, form[k]])), ...imagePart } });
        setCurrent(r.collection);
        setForm(formOf(r.collection));
        setImage(undefined);
        setNotice(r.warning ? { kind: "warning", text: r.warning } : { kind: "success", text: changed.includes("rules") ? "Đã lưu lên Shopify. Danh sách sản phẩm cập nhật sau vài giây." : "Đã lưu lên Shopify" });
      } else {
        const { handle, rules, ...rest } = form;
        const r = await api<{ id: string; warning: string | null }>(`/collections/${storeId}`, {
          body: { ...rest, ...(handle ? { handle } : {}), rules: rules.conditions.length ? rules : null, ...imagePart, productIds: picked.map((p) => p.id) },
        });
        if (r.warning) sessionStorage.setItem(NOTICE_KEY, r.warning);
        router.replace(`/collections/${storeId}/${gidNumber(r.id)}`);
        return;
      }
    } catch (err) {
      setNotice({ kind: "danger", text: errText(err, "Không lưu được") });
    }
    setSaving(false);
  }

  async function remove() {
    setSaving(true);
    try {
      await api(`/collections/${storeId}/${id}`, { method: "DELETE" });
      router.replace(`/collections?store=${storeId}`);
    } catch (err) {
      setNotice({ kind: "danger", text: errText(err, "Không xoá được") });
      setConfirmDelete(false);
      setSaving(false);
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    setNotice(null);
    try {
      const u = await uploadFile(file, () => undefined);
      setImage({ id: u.id, url: u.url });
    } catch (err) {
      setNotice({ kind: "danger", text: errText(err, "Tải ảnh thất bại") });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const back = <Link href={`/collections?store=${storeId}`} className="small">← Collections</Link>;
  if (loadError) return <>{back}<div role="alert" className="alert alert-danger">{loadError}</div></>;
  if (id && !current) return <p className="muted" role="status">Đang tải…</p>;

  const disabled = !canEdit || saving;
  const imageUrl = image === undefined ? (current?.imageUrl ?? null) : (image?.url ?? null);
  const handleInUse = !!current && form.handle !== current.handle && current.templates.length > 0;

  return (
    <>
      <div className="page-head">
        <div>
          {back}
          <h1>{current ? current.title : "Tạo collection"}</h1>
          <p className="sub">{store?.name ?? ""}{current?.productsCount != null ? ` · ${current.productsCount} sản phẩm` : ""}</p>
        </div>
        <div className="row">
          {current?.storefrontUrl && <a className="btn" href={current.storefrontUrl} target="_blank" rel="noreferrer">Xem trên store</a>}
          {current && <a className="btn" href={current.adminUrl} target="_blank" rel="noreferrer">Mở trong Shopify</a>}
          {current && canEdit && <button type="button" className="btn" disabled={saving} onClick={() => setMenuOpen(true)}>Thêm vào menu</button>}
          {canEdit && <button type="button" className="btn btn-primary" disabled={!canSave} onClick={() => void save()}>{saving ? "Đang lưu…" : id ? "Lưu" : "Tạo collection"}</button>}
        </div>
      </div>

      {notice && <div role={notice.kind === "success" ? "status" : "alert"} className={`alert alert-${notice.kind}`}>{notice.text}</div>}
      {!canEdit && <div role="note" className="alert alert-info">Chỉ Admin sửa được collection.</div>}

      <div className="editor">
        <div className="editor-main">
          <section className="card" aria-label="Thông tin">
            <div className="field">
              <label htmlFor="c-title">Tên</label>
              <input id="c-title" className="input" maxLength={255} value={form.title} disabled={disabled} onChange={(e) => set({ title: e.target.value })} placeholder="Ví dụ: Dog Bandanas" />
            </div>
            <div className="field">
              <label htmlFor="c-desc">Mô tả (HTML)</label>
              <textarea id="c-desc" className="input" rows={5} style={{ height: "auto", padding: 12 }} value={form.descriptionHtml} disabled={disabled} onChange={(e) => set({ descriptionHtml: e.target.value })} />
            </div>
          </section>

          <section className="card" aria-labelledby="c-rules">
            <div className="card-head">
              <div>
                <h2 id="c-rules">Tự động xếp sản phẩm</h2>
                <p>Không có điều kiện nào thì là collection chọn tay.</p>
              </div>
            </div>
            {current && current.otherConditions.length > 0 && (
              <div role="note" className="alert alert-info">Còn điều kiện chỉ sửa được trên Shopify: {current.otherConditions.join(", ")}. Các điều kiện này được giữ nguyên.</div>
            )}
            {current?.rulesLocked && <div role="note" className="alert alert-info">Collection này có nhiều nguồn điều kiện, cần sửa điều kiện trên Shopify.</div>}
            <RulesEditor value={form.rules} onChange={(rules) => set({ rules })} disabled={disabled || current?.rulesLocked} currency={store?.currency ?? "USD"} />
            {incomplete && <p className="small" style={{ color: "var(--danger)" }}>Nhập giá trị cho mọi điều kiện.</p>}
          </section>

          {id ? (
            <CollectionProducts key={current!.updatedAt} storeId={storeId} id={id} smart={current!.kind === "SMART"} canEdit={canEdit} onNotice={setNotice} />
          ) : (
            <section className="card" aria-labelledby="c-products">
              <div className="card-head">
                <h2 id="c-products">Sản phẩm</h2>
                <button type="button" className="btn" onClick={() => setPickOpen(true)} disabled={disabled}>Thêm sản phẩm</button>
              </div>
              {picked.length ? <ProductRows products={picked} onRemove={(p) => setPicked((prev) => prev.filter((x) => x.id !== p.id))} disabled={disabled} /> : <p className="muted">Chưa chọn sản phẩm nào.</p>}
              <ProductPickerDialog open={pickOpen} storeId={storeId} existing={new Set(picked.map((p) => p.id))} onClose={() => setPickOpen(false)} onPick={(list) => { setPicked((prev) => [...prev, ...list]); setPickOpen(false); }} />
            </section>
          )}

          <section className="card" aria-labelledby="c-seo">
            <h2 id="c-seo">SEO</h2>
            <div className="field">
              <label htmlFor="c-seo-title">Tiêu đề trang</label>
              <input id="c-seo-title" className="input" maxLength={255} value={form.seoTitle} disabled={disabled} placeholder={form.title} onChange={(e) => set({ seoTitle: e.target.value })} />
              <span className="hint">{form.seoTitle.length} ký tự, nên dưới 70</span>
            </div>
            <div className="field">
              <label htmlFor="c-seo-desc">Meta description</label>
              <textarea id="c-seo-desc" className="input" rows={3} maxLength={1000} style={{ height: "auto", padding: 12 }} value={form.seoDescription} disabled={disabled} onChange={(e) => set({ seoDescription: e.target.value })} />
              <span className="hint">{form.seoDescription.length} ký tự, nên dưới 160</span>
            </div>
            <div className="field">
              <label htmlFor="c-handle">Handle</label>
              <input id="c-handle" className="input mono" maxLength={255} value={form.handle} disabled={disabled} placeholder={toHandle(form.title) || "dog-bandanas"} aria-invalid={badHandle || undefined} onChange={(e) => set({ handle: e.target.value.toLowerCase().replace(/\s+/g, "-") })} />
              <span className="hint">{id ? "Đổi handle thì link cũ tự chuyển sang link mới." : "Để trống thì Shopify tạo theo tên."}</span>
              {badHandle && <span className="error">Chỉ dùng chữ thường không dấu, số và dấu -</span>}
              {handleInUse && <span className="error">Template {current.templates.join(", ")} đang gắn handle cũ: sau khi lưu, vào template chọn lại collection.</span>}
            </div>
          </section>
        </div>

        <aside className="editor-aside">
          <section className="card" aria-labelledby="c-show" style={{ gap: 12 }}>
            <h2 id="c-show">Hiển thị</h2>
            <label className="check">
              <input type="checkbox" checked={form.published} disabled={disabled} onChange={(e) => set({ published: e.target.checked })} />
              Hiện trên Online Store
            </label>
            <div className="field">
              <label htmlFor="c-sort">Thứ tự sản phẩm</label>
              <select id="c-sort" className="input" value={form.sortOrder} disabled={disabled} onChange={(e) => set({ sortOrder: e.target.value })}>
                {SORT_ORDERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
          </section>
          <section className="card" aria-labelledby="c-img" style={{ gap: 12 }}>
            <h2 id="c-img">Ảnh</h2>
            {imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- ảnh CDN Shopify hoặc ảnh vừa tải lên
              <img src={imageUrl} alt={`Ảnh collection ${form.title}`} style={{ width: "100%", maxHeight: 260, objectFit: "contain", borderRadius: 8, background: "var(--bg)" }} />
            ) : (
              <p className="small muted">Chưa có ảnh</p>
            )}
            {canEdit && (
              <div className="row" style={{ gap: 8 }}>
                <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="sr-only" aria-label="Chọn ảnh collection" tabIndex={-1} onChange={(e) => void onFile(e.target.files?.[0])} />
                <button type="button" className="btn btn-sm" disabled={disabled || uploading} onClick={() => fileRef.current?.click()}>{uploading ? "Đang tải…" : imageUrl ? "Đổi ảnh" : "Chọn ảnh"}</button>
                {imageUrl && <button type="button" className="btn btn-sm" disabled={disabled || uploading} onClick={() => setImage(current?.imageUrl ? null : undefined)}>Bỏ ảnh</button>}
              </div>
            )}
          </section>
          {current && current.templates.length > 0 && (
            <section className="card" aria-labelledby="c-tpl" style={{ gap: 8 }}>
              <h2 id="c-tpl">Template đang gắn</h2>
              <p className="small">{current.templates.join(", ")}</p>
            </section>
          )}
          {id && canEdit && <button type="button" className="btn btn-danger" onClick={() => setConfirmDelete(true)} disabled={saving}>Xoá collection</button>}
        </aside>
      </div>

      {current && <AddToMenuDialog open={menuOpen} storeId={storeId} collection={current} onClose={() => setMenuOpen(false)} onDone={(n) => { setMenuOpen(false); setNotice(n); }} />}
      <ConfirmDialog open={confirmDelete} title={`Xoá collection “${current?.title ?? ""}”?`} confirmLabel="Xoá trên Shopify" danger pending={saving} onConfirm={() => void remove()} onCancel={() => setConfirmDelete(false)}>
        Collection bị xoá hẳn trên Shopify, không khôi phục được. Sản phẩm bên trong không bị xoá.
        {current && current.templates.length > 0 && ` Template ${current.templates.join(", ")} đang gắn collection này: khi đăng sẽ bỏ qua nó.`}
      </ConfirmDialog>
    </>
  );
}
