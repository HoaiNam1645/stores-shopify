"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { DataTable } from "@/components/data-table";
import { StoreStatusChip } from "@/components/store-status";
import { useUser } from "@/components/user-context";
import { api, ApiError } from "@/lib/api";
import { formatNumber, timeAgo } from "@/lib/format";
import type { Store } from "@/lib/types";

export function StoresList() {
  const user = useUser();
  const router = useRouter();
  const isAdmin = user.role === "ADMIN";
  const [stores, setStores] = useState<Store[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState<string | null>(null);

  useEffect(() => {
    api<{ stores: Store[] }>("/stores")
      .then(({ stores }) => setStores(stores))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được danh sách store"));
  }, []);

  async function recheck(id: string) {
    setChecking(id);
    try {
      const { store } = await api<{ store: Store }>(`/stores/${id}/check`, { method: "POST" });
      setStores((prev) => prev?.map((s) => (s.id === id ? store : s)) ?? null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không kiểm tra được store");
    } finally {
      setChecking(null);
    }
  }

  const problems = stores?.filter((s) => s.status !== "CONNECTED" || s.missingScopes.length > 0) ?? [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Store</h1>
          <p className="sub">
            {isAdmin
              ? "Admin kết nối store và cấp quyền cho từng User. Trạng thái và số liệu tự làm mới mỗi 10 phút."
              : "Các store Admin đã cấp cho bạn. Trạng thái và số liệu tự làm mới mỗi 10 phút."}
          </p>
        </div>
        {isAdmin && (
          <Link href="/stores/new" className="btn btn-primary">
            + Thêm store
          </Link>
        )}
      </div>

      {error && <div role="alert" className="alert alert-danger">{error}</div>}

      {problems.length > 0 && (
        <div role="status" className="alert alert-warning">
          {problems.length} store cần xử lý: {problems.map((s) => s.name).join(", ")}.
          {!isAdmin && " Liên hệ Admin để kết nối lại."}
        </div>
      )}

      {stores === null && !error && <p className="muted">Đang tải…</p>}

      {stores?.length === 0 && (
        <div className="card empty">
          {isAdmin ? (
            <>
              <div className="title">Chưa có store nào</div>
              <p className="muted">Thêm store đầu tiên bằng domain và Client ID/Secret.</p>
              <Link href="/stores/new" className="btn btn-primary">Thêm store</Link>
            </>
          ) : (
            <>
              <div className="title">Bạn chưa được cấp store nào</div>
              <p className="muted">Liên hệ Admin để được cấp quyền dùng store.</p>
            </>
          )}
        </div>
      )}

      {stores && stores.length > 0 && (
        <DataTable
          label="Danh sách store"
          rows={stores}
          rowKey={(s) => s.id}
          onRowClick={isAdmin ? (s) => router.push(`/stores/${s.id}`) : undefined}
          columns={[
            {
              key: "name",
              header: "Store",
              render: (s) => (
                <>
                  <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                    <span style={{ fontWeight: 600 }}>{s.name}</span>
                    {s.currency && <span className="chip chip-neutral mono" style={{ height: 20, fontSize: 11 }}>{s.currency}</span>}
                  </div>
                  <div className="small muted" title={s.domain}>{s.domain}</div>
                </>
              ),
            },
            { key: "status", header: "Kết nối", width: 140, render: (s) => <StoreStatusChip store={s} /> },
            { key: "products", header: "Sản phẩm", width: 90, render: (s) => formatNumber(s.productsCount) },
            { key: "orders", header: "Đơn hôm nay", width: 110, render: (s) => formatNumber(s.ordersToday) },
            {
              key: "checked",
              header: "Kiểm tra",
              width: 140,
              muted: true,
              render: (s) => (s.lastError ? <span style={{ color: "var(--warning)" }} title={s.lastError}>{s.lastError}</span> : timeAgo(s.lastCheckedAt)),
            },
            ...(isAdmin
              ? [
                  {
                    key: "members",
                    header: "Người dùng",
                    width: 110,
                    render: (s: Store) => (s.memberCount ? `${s.memberCount} user` : <span className="chip chip-neutral">Chưa gán</span>),
                  },
                  {
                    key: "actions",
                    header: "Thao tác",
                    width: 140,
                    actions: true,
                    render: (s: Store) => (
                      <button type="button" className="btn btn-sm" onClick={() => recheck(s.id)} disabled={checking === s.id}>
                        {checking === s.id ? "Đang kiểm tra…" : "Kiểm tra lại"}
                      </button>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}
    </>
  );
}
