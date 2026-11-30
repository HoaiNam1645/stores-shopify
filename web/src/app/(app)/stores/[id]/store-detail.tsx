"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ConfirmDialog, CopyButton } from "@/components/dialogs";
import { ScopeChecklist } from "@/components/scope-checklist";
import { StoreStatusChip } from "@/components/store-status";
import { api, ApiError } from "@/lib/api";
import { formatDateTime, formatNumber, timeAgo } from "@/lib/format";
import type { Store } from "@/lib/types";
import { StoreMembers } from "./store-members";

type Notice = { kind: "success" | "danger"; text: string } | null;

export function StoreDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [store, setStore] = useState<Store | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [creds, setCreds] = useState<{ clientId: string; clientSecret: string } | null>(null);
  const [showCredForm, setShowCredForm] = useState(false);
  const [newClientId, setNewClientId] = useState("");
  const [newSecret, setNewSecret] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const applyStore = useCallback((s: Store) => {
    setStore(s);
    setName(s.name);
  }, []);

  useEffect(() => {
    api<{ store: Store }>(`/stores/${id}`)
      .then(({ store }) => applyStore(store))
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : "Không tải được store"));
  }, [id, applyStore]);

  async function run<T>(key: string, fn: () => Promise<T>, success?: string): Promise<T | undefined> {
    setBusy(key);
    setNotice(null);
    try {
      const out = await fn();
      if (success) setNotice({ kind: "success", text: success });
      return out;
    } catch (err) {
      setNotice({ kind: "danger", text: err instanceof ApiError ? err.message : "Thao tác thất bại" });
      return undefined;
    } finally {
      setBusy(null);
    }
  }

  async function saveName(e: FormEvent) {
    e.preventDefault();
    const out = await run("name", () => api<{ store: Store }>(`/stores/${id}`, { method: "PATCH", body: { name } }), "Đã lưu tên store");
    if (out) applyStore(out.store);
  }

  async function recheck() {
    const out = await run("check", () => api<{ store: Store }>(`/stores/${id}/check`, { method: "POST" }));
    if (out) {
      applyStore(out.store);
      setNotice(
        out.store.status === "CONNECTED"
          ? { kind: "success", text: "Kết nối tốt, đã cập nhật số liệu" }
          : { kind: "danger", text: out.store.lastError ?? "Kết nối lỗi" },
      );
    }
  }

  async function reveal() {
    const out = await run("reveal", () => api<{ credentials: { clientId: string; clientSecret: string } }>(`/stores/${id}/credentials`, { method: "POST" }));
    if (out) setCreds(out.credentials);
  }

  async function saveCreds(e: FormEvent) {
    e.preventDefault();
    const body: Record<string, string> = {};
    if (newClientId.trim()) body.clientId = newClientId.trim();
    if (newSecret.trim()) body.clientSecret = newSecret.trim();
    if (!Object.keys(body).length) return setNotice({ kind: "danger", text: "Nhập Client ID hoặc Client Secret mới" });
    const out = await run("creds", () => api<{ store: Store }>(`/stores/${id}`, { method: "PATCH", body }), "Đã kiểm tra và lưu thông tin kết nối mới");
    if (out) {
      applyStore(out.store);
      setShowCredForm(false);
      setNewClientId("");
      setNewSecret("");
      setCreds(null);
    }
  }

  async function remove() {
    const out = await run("delete", () => api(`/stores/${id}`, { method: "DELETE" }));
    if (out) router.replace("/stores");
    else setConfirmDelete(false);
  }

  if (loadError) {
    return (
      <div className="stack">
        <Link href="/stores" className="small" style={{ textDecoration: "none" }}>← Store</Link>
        <div role="alert" className="alert alert-danger">{loadError}</div>
      </div>
    );
  }
  if (!store) return <p className="muted">Đang tải…</p>;

  return (
    <>
      <div className="stack" style={{ gap: 8 }}>
        <Link href="/stores" className="small" style={{ textDecoration: "none" }}>← Store</Link>
        <div className="page-head">
          <div className="row">
            <h1>{store.name}</h1>
            <StoreStatusChip store={store} />
          </div>
          <div className="row">
            <button type="button" className="btn" onClick={recheck} disabled={busy !== null}>
              {busy === "check" ? "Đang kiểm tra…" : "Kiểm tra lại"}
            </button>
            <a className="btn" href={`https://${store.domain}/admin`} target="_blank" rel="noreferrer">Mở Shopify admin ↗</a>
          </div>
        </div>
        <p className="muted">{store.domain} · kiểm tra {timeAgo(store.lastCheckedAt)}</p>
      </div>

      {notice && <div role={notice.kind === "danger" ? "alert" : "status"} className={`alert alert-${notice.kind}`}>{notice.text}</div>}
      {store.lastError && store.status !== "CONNECTED" && (
        <div role="alert" className="alert alert-warning">{store.lastError}</div>
      )}

      <div className="split">
        <div className="stack" style={{ gap: 24 }}>
          <form className="card" onSubmit={saveName} aria-labelledby="general-title">
            <h2 id="general-title">Thông tin chung</h2>
            <div className="field">
              <label htmlFor="store-name">Tên hiển thị</label>
              <input id="store-name" className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} />
            </div>
            <div className="row">
              <button type="submit" className="btn btn-primary" disabled={busy !== null || name.trim() === store.name}>
                {busy === "name" ? "Đang lưu…" : "Lưu tên"}
              </button>
            </div>
          </form>

          <section className="card" aria-labelledby="cred-title">
            <h2 id="cred-title">Client ID / Secret</h2>
            {creds ? (
              <div className="stack" style={{ gap: 10 }}>
                <div className="field">
                  <span className="label">Client ID</span>
                  <div className="secret-box"><span style={{ flex: 1 }}>{creds.clientId}</span><CopyButton value={creds.clientId} /></div>
                </div>
                <div className="field">
                  <span className="label">Client Secret</span>
                  <div className="secret-box"><span style={{ flex: 1 }}>{creds.clientSecret}</span><CopyButton value={creds.clientSecret} /></div>
                </div>
                <div className="row">
                  <button type="button" className="btn btn-sm" onClick={() => setCreds(null)}>Ẩn</button>
                  <span className="xs muted">Lần xem này đã được ghi vào nhật ký.</span>
                </div>
              </div>
            ) : (
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span className="mono">{store.clientIdPreview}</span>
                <button type="button" className="btn btn-sm" onClick={reveal} disabled={busy !== null}>
                  {busy === "reveal" ? "Đang tải…" : "Hiện Client ID/Secret"}
                </button>
              </div>
            )}
            <div style={{ height: 1, background: "var(--divider)" }} />
            {showCredForm ? (
              <form className="stack" onSubmit={saveCreds} style={{ gap: 12 }}>
                <div className="field">
                  <label htmlFor="new-client-id">Client ID mới</label>
                  <input id="new-client-id" className="input mono" value={newClientId} onChange={(e) => setNewClientId(e.target.value)} placeholder="Bỏ trống = giữ nguyên" autoComplete="off" />
                </div>
                <div className="field">
                  <label htmlFor="new-secret">Client Secret mới</label>
                  <input id="new-secret" type="password" className="input" value={newSecret} onChange={(e) => setNewSecret(e.target.value)} placeholder="Bỏ trống = giữ nguyên" autoComplete="new-password" />
                  <span className="hint">Hệ thống kiểm tra kết nối trước khi lưu; sai thì giữ thông tin cũ.</span>
                </div>
                <div className="row">
                  <button type="submit" className="btn btn-primary" disabled={busy !== null}>{busy === "creds" ? "Đang kiểm tra…" : "Kiểm tra và lưu"}</button>
                  <button type="button" className="btn" onClick={() => setShowCredForm(false)} disabled={busy !== null}>Huỷ</button>
                </div>
              </form>
            ) : (
              <div className="row">
                <button type="button" className="btn btn-sm" onClick={() => setShowCredForm(true)}>Đổi Client ID/Secret</button>
              </div>
            )}
          </section>

          <section className="card" aria-labelledby="danger-title">
            <h2 id="danger-title">Xoá store</h2>
            <p className="muted">Xoá thông tin kết nối khỏi hệ thống. Sản phẩm đã đăng trên Shopify vẫn giữ nguyên.</p>
            <div className="row">
              <button type="button" className="btn btn-danger" onClick={() => setConfirmDelete(true)} disabled={busy !== null}>Xoá store</button>
            </div>
          </section>
        </div>

        <div className="stack" style={{ gap: 24 }}>
          <StoreMembers storeId={store.id} onSaved={() => setNotice({ kind: "success", text: "Đã lưu quyền dùng store" })} />
          <section className="card" aria-labelledby="scope-title">
            <h2 id="scope-title">Quyền của app</h2>
            <ScopeChecklist missing={store.missingScopes} />
          </section>
          <section className="card" aria-labelledby="info-title">
            <h2 id="info-title">Thông tin store</h2>
            <dl className="dl">
              <div><dt>Tên shop trên Shopify</dt><dd>{store.shopName ?? "—"}</dd></div>
              <div><dt>Tiền tệ</dt><dd>{store.currency ?? "—"}</dd></div>
              <div><dt>Múi giờ</dt><dd>{store.timezone ?? "—"}</dd></div>
              <div><dt>Theme đang dùng</dt><dd>{store.themeName ?? "—"}</dd></div>
              <div><dt>Sản phẩm</dt><dd>{formatNumber(store.productsCount)}</dd></div>
              <div><dt>Đơn hôm nay</dt><dd>{formatNumber(store.ordersToday)}</dd></div>
              <div><dt>Token hết hạn</dt><dd>{formatDateTime(store.tokenExpiresAt)}</dd></div>
              <div><dt>Thêm vào lúc</dt><dd>{formatDateTime(store.createdAt)}</dd></div>
            </dl>
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title={`Xoá ${store.name} khỏi danh sách?`}
        confirmLabel="Xoá"
        danger
        pending={busy === "delete"}
        onConfirm={remove}
        onCancel={() => setConfirmDelete(false)}
      >
        Thông tin kết nối bị xoá. Sản phẩm đã đăng trên store vẫn giữ nguyên.
      </ConfirmDialog>
    </>
  );
}
