"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ScopeChecklist } from "@/components/scope-checklist";
import { api, ApiError } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import type { Store, StoreInspection } from "@/lib/types";

interface Values {
  name: string;
  domain: string;
  clientId: string;
  clientSecret: string;
}

export function NewStoreForm() {
  const router = useRouter();
  const [values, setValues] = useState<Values>({ name: "", domain: "", clientId: "", clientSecret: "" });
  const [result, setResult] = useState<StoreInspection | null>(null);
  const [checkedFor, setCheckedFor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"verify" | "save" | null>(null);

  const credsKey = `${values.domain}|${values.clientId}|${values.clientSecret}`;
  const resultIsCurrent = result !== null && checkedFor === credsKey;

  function set<K extends keyof Values>(key: K, value: string) {
    setValues((v) => ({ ...v, [key]: value }));
  }

  async function verify() {
    setPending("verify");
    setError(null);
    try {
      const { result } = await api<{ result: StoreInspection }>("/stores/verify", {
        body: { domain: values.domain, clientId: values.clientId, clientSecret: values.clientSecret },
      });
      setResult(result);
      setCheckedFor(credsKey);
      if (!values.name) set("name", result.shopName);
    } catch (err) {
      setResult(null);
      setError(err instanceof ApiError ? err.message : "Không kiểm tra được kết nối");
    } finally {
      setPending(null);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setPending("save");
    setError(null);
    try {
      const { store } = await api<{ store: Store }>("/stores", { body: values });
      router.push(`/stores/${store.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không lưu được store");
      setPending(null);
    }
  }

  const canVerify = values.domain && values.clientId && values.clientSecret;

  return (
    <form onSubmit={onSubmit} className="stack" style={{ gap: 24 }}>
      <div className="stack" style={{ gap: 8 }}>
        <Link href="/stores" className="small" style={{ textDecoration: "none" }}>← Store</Link>
        <h1>Thêm store</h1>
        <p className="muted">Nhập thông tin app trong Dev Dashboard. Hệ thống lấy token bằng client credentials và tự làm mới.</p>
      </div>

      {error && <div role="alert" className="alert alert-danger">{error}</div>}

      <div className="split">
        <section className="card" aria-labelledby="conn-title">
          <h2 id="conn-title">Thông tin kết nối</h2>
          <div className="field">
            <label htmlFor="name">Tên hiển thị</label>
            <input id="name" className="input" value={values.name} onChange={(e) => set("name", e.target.value)} required maxLength={100} />
          </div>
          <div className="field">
            <label htmlFor="domain">Domain</label>
            <div className="input-group">
              <input
                id="domain"
                className="input"
                value={values.domain}
                onChange={(e) => set("domain", e.target.value.replace(/\.myshopify\.com.*$/i, ""))}
                placeholder="ten-store"
                required
                autoComplete="off"
              />
              <span className="addon">.myshopify.com</span>
            </div>
          </div>
          <div className="field">
            <label htmlFor="clientId">Client ID</label>
            <input id="clientId" className="input mono" value={values.clientId} onChange={(e) => set("clientId", e.target.value)} required autoComplete="off" />
          </div>
          <div className="field">
            <label htmlFor="clientSecret">Client Secret</label>
            <input id="clientSecret" type="password" className="input" value={values.clientSecret} onChange={(e) => set("clientSecret", e.target.value)} required autoComplete="new-password" />
            <span className="hint">Lưu mã hoá. Sau khi lưu, chỉ Admin xem lại được và mỗi lần xem đều được ghi lại.</span>
          </div>
          <div className="row">
            <button type="button" className="btn btn-outline" onClick={verify} disabled={!canVerify || pending !== null}>
              {pending === "verify" ? "Đang kiểm tra…" : "Kiểm tra kết nối"}
            </button>
          </div>
        </section>

        <section className="card" aria-labelledby="check-title" aria-live="polite">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 id="check-title">Kết quả kiểm tra</h2>
            {resultIsCurrent &&
              (result.missingScopes.length ? (
                <span className="chip chip-warning">Thiếu {result.missingScopes.length} scope</span>
              ) : (
                <span className="chip chip-success">Đủ quyền</span>
              ))}
          </div>
          {!resultIsCurrent && <p className="muted">Bấm “Kiểm tra kết nối” để xem scope, tiền tệ và theme của store trước khi lưu.</p>}
          {resultIsCurrent && (
            <>
              <div className="stack" style={{ gap: 10 }}>
                <div className="small muted" style={{ fontWeight: 600 }}>Scope</div>
                <ScopeChecklist missing={result.missingScopes} />
              </div>
              <div style={{ height: 1, background: "var(--divider)" }} />
              <dl className="dl">
                <div><dt>Tên shop</dt><dd>{result.shopName}</dd></div>
                <div><dt>Tiền tệ</dt><dd>{result.currency}</dd></div>
                <div><dt>Múi giờ</dt><dd>{result.timezone}</dd></div>
                <div><dt>Theme đang dùng</dt><dd>{result.themeName ?? "—"}</dd></div>
                <div><dt>Sản phẩm</dt><dd>{formatNumber(result.productsCount)}</dd></div>
                <div><dt>Đơn hôm nay</dt><dd>{formatNumber(result.ordersToday)}</dd></div>
              </dl>
            </>
          )}
        </section>
      </div>

      <div className="row" style={{ justifyContent: "flex-end" }}>
        <Link href="/stores" className="btn">Huỷ</Link>
        <button type="submit" className="btn btn-primary" disabled={pending !== null}>
          {pending === "save" ? "Đang lưu…" : "Lưu store"}
        </button>
      </div>
    </form>
  );
}
