"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { DataTable } from "@/components/data-table";
import { RowMenu } from "@/components/row-menu";
import { useUser } from "@/components/user-context";
import { api, ApiError } from "@/lib/api";
import { priceRange, type TargetStatus } from "@/lib/listing-types";

type State = "RUNNING" | "SUCCEEDED" | "FAILED" | "PARTIAL";

interface Row {
  id: string;
  title: string;
  productCode: string;
  status: "DRAFT" | "ACTIVE";
  templateName: string;
  templateCode: string;
  variantCount: number;
  priceMin: number | null;
  priceMax: number | null;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  thumbnailUrl: string | null;
  state: State;
  targets: { id: string; storeId: string | null; storeName: string; status: TargetStatus; error: string | null; adminUrl: string | null; shopStatus: ShopStatus | null }[];
}

/** Trạng thái thật trên Shopify (đồng bộ từ store). */
type ShopStatus = "ACTIVE" | "DRAFT" | "ARCHIVED" | "UNLISTED" | "DELETED";
const SHOP_CHIP: Record<ShopStatus, [string, string]> = {
  ACTIVE: ["chip-success", "Active"],
  DRAFT: ["chip-info", "Draft"],
  ARCHIVED: ["chip-neutral", "Archived"],
  UNLISTED: ["chip-neutral", "Unlisted"],
  DELETED: ["chip-danger", "Đã xoá"],
};

/** Trạng thái hiện trên store của từng store đăng xong; chưa đồng bộ thì theo trạng thái đã đăng. */
function shopStatuses(r: Row): { store: string; status: ShopStatus }[] {
  return r.targets.filter((t) => t.status === "SUCCEEDED").map((t) => ({ store: t.storeName, status: t.shopStatus ?? r.status }));
}

const STATE_CHIP: Record<State, [string, string]> = {
  RUNNING: ["chip-info", "Đang chạy"],
  SUCCEEDED: ["chip-success", "Hoàn tất"],
  FAILED: ["chip-danger", "Lỗi"],
  PARTIAL: ["chip-warning", "Có store lỗi"],
};

const PERIODS = [
  { value: "", label: "Mọi thời gian" },
  { value: "today", label: "Hôm nay" },
  { value: "7", label: "7 ngày qua" },
  { value: "30", label: "30 ngày qua" },
];

function fromOf(period: string): string | null {
  if (!period) return null;
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  if (period !== "today") d.setDate(d.getDate() - Number(period) + 1);
  return d.toISOString();
}

function when(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  const hm = d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `Hôm nay ${hm}`;
  if (d.toDateString() === y.toDateString()) return `Hôm qua ${hm}`;
  return `${d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" })} ${hm}`;
}

export function HistoryList() {
  const router = useRouter();
  const pathname = usePathname();
  /** ?batch=<id>: chỉ lượt đăng của một lô đăng hàng loạt (từ trang tiến độ lô). */
  const batchId = useSearchParams().get("batch") ?? "";
  const isAdmin = useUser().role === "ADMIN";
  const [rows, setRows] = useState<Row[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [facets, setFacets] = useState<{ stores: { id: string; name: string }[]; users: { id: string; name: string }[] }>({ stores: [], users: [] });
  const [filter, setFilter] = useState({ q: "", createdById: "", storeId: "", state: "", period: "", shop: "" });
  /** Đồng bộ với Shopify khi mở trang: xong mà có thay đổi thì tải lại danh sách. */
  const [sync, setSync] = useState<{ running: boolean; at: Date | null; error: string | null }>({ running: true, at: null, error: null });
  const [reloadKey, setReloadKey] = useState(0);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [exporting, setExporting] = useState(false);

  const params = (extra: Record<string, string> = {}) => {
    const p = new URLSearchParams();
    if (filter.q) p.set("q", filter.q);
    if (filter.createdById) p.set("createdById", filter.createdById);
    if (filter.storeId) p.set("storeId", filter.storeId);
    if (filter.state) p.set("state", filter.state);
    if (filter.shop) p.set("shop", filter.shop);
    if (batchId) p.set("batchId", batchId);
    const from = fromOf(filter.period);
    if (from) p.set("from", from);
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    return p.toString();
  };
  const query = params();

  useEffect(() => {
    api<{ stores: { id: string; name: string }[]; users: { id: string; name: string }[] }>("/listings/facets").then(setFacets).catch(() => undefined);
  }, []);

  const runSync = () =>
    api<{ changed: number; failed: string[] }>("/listings/sync-shop", { method: "POST" })
      .then((r) => {
        setSync({ running: false, at: new Date(), error: r.failed.length ? `Không đồng bộ được ${r.failed.join(", ")}` : null });
        if (r.changed > 0) setReloadKey((k) => k + 1);
      })
      .catch((err) => setSync({ running: false, at: null, error: err instanceof ApiError ? err.message : "Không đồng bộ được với Shopify" }));
  function syncShop() {
    setSync((s) => ({ ...s, running: true, error: null }));
    void runSync();
  }
  // Mở trang: lấy trạng thái mới nhất từ Shopify (server bỏ qua store vừa đồng bộ trong 1 phút).
  useEffect(() => {
    void runSync();
  }, []);

  // Gõ tìm: chờ 300 ms rồi mới lọc.
  useEffect(() => {
    const t = setTimeout(() => setFilter((f) => (f.q === q.trim() ? f : { ...f, q: q.trim() })), 300);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    let cancelled = false;
    api<{ listings: Row[]; nextCursor: string | null }>(`/listings${query ? `?${query}` : ""}`)
      .then((r) => {
        if (cancelled) return;
        setRows(r.listings);
        setCursor(r.nextCursor);
        setSelected(new Set());
        setError(null);
      })
      .catch((err) => !cancelled && setError(err instanceof ApiError ? err.message : "Không tải được lịch sử"));
    return () => {
      cancelled = true;
    };
  }, [query, reloadKey]);

  // Còn lượt đang chạy thì tự làm mới mỗi 5 giây.
  const running = rows?.some((r) => r.state === "RUNNING") ?? false;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      api<{ listings: Row[] }>(`/listings${query ? `?${query}` : ""}`)
        .then((r) => setRows((prev) => (prev ? prev.map((row) => r.listings.find((x) => x.id === row.id) ?? row) : prev)))
        .catch(() => undefined);
    }, 5000);
    return () => clearInterval(t);
  }, [running, query]);

  async function more() {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const r = await api<{ listings: Row[]; nextCursor: string | null }>(`/listings?${params({ cursor })}`);
      setRows((prev) => [...(prev ?? []), ...r.listings]);
      setCursor(r.nextCursor);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không tải thêm được");
    } finally {
      setLoadingMore(false);
    }
  }

  async function exportCsv() {
    setExporting(true);
    setError(null);
    try {
      const qs = selected.size ? `ids=${[...selected].join(",")}` : query;
      const res = await fetch(`/api/listings/export.csv${qs ? `?${qs}` : ""}`, { credentials: "same-origin" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string | string[] };
        throw new Error(Array.isArray(body.message) ? body.message.join(". ") : body.message || "Không xuất được CSV");
      }
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "san-pham.csv";
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setExporting(false);
    }
  }

  const allSelected = !!rows?.length && rows.every((r) => selected.has(r.id));
  const toggle = (id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const filtering = filter.q || filter.createdById || filter.storeId || filter.state || filter.period || filter.shop || batchId;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Lịch sử đăng</h1>
          <p className="sub">{isAdmin ? "Mọi lượt đăng của tất cả tài khoản." : "Các lượt đăng của bạn."}</p>
        </div>
        <div className="row">
          <Link href="/publish/batches" className="btn">Các lô đăng</Link>
          <button type="button" className="btn" onClick={() => void exportCsv()} disabled={exporting || !rows?.length}>
            {exporting ? "Đang xuất…" : selected.size ? `Xuất CSV ${selected.size} sản phẩm đã chọn` : filtering ? "Xuất CSV theo bộ lọc" : "Xuất CSV tất cả"}
          </button>
          <Link href="/publish" className="btn btn-primary">+ Đăng sản phẩm</Link>
        </div>
      </div>

      {error && <div role="alert" className="alert alert-danger">{error}</div>}
      {batchId && (
        <div role="status" className="alert alert-info">
          Đang xem lượt đăng của một lô đăng hàng loạt.
          <Link href={`/publish/batches/${batchId}`}>Xem tiến độ lô</Link>
          <button type="button" className="btn btn-sm" onClick={() => router.replace(pathname)}>Bỏ lọc lô</button>
        </div>
      )}

      <div className="row">
        <label htmlFor="h-q" className="sr-only">Tìm sản phẩm</label>
        <input id="h-q" type="search" className="input" placeholder="Tìm theo tên, mã sản phẩm hoặc mã template" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: "1 1 240px", maxWidth: 360 }} />
        {isAdmin && (
          <>
            <label htmlFor="h-user" className="sr-only">Người đăng</label>
            <select id="h-user" className="input" style={{ width: "auto" }} value={filter.createdById} onChange={(e) => setFilter({ ...filter, createdById: e.target.value })}>
              <option value="">Mọi người đăng</option>
              {facets.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </>
        )}
        <label htmlFor="h-store" className="sr-only">Store</label>
        <select id="h-store" className="input" style={{ width: "auto" }} value={filter.storeId} onChange={(e) => setFilter({ ...filter, storeId: e.target.value })}>
          <option value="">Mọi store</option>
          {facets.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <label htmlFor="h-state" className="sr-only">Trạng thái</label>
        <select id="h-state" className="input" style={{ width: "auto" }} value={filter.state} onChange={(e) => setFilter({ ...filter, state: e.target.value })}>
          <option value="">Mọi trạng thái</option>
          <option value="succeeded">Hoàn tất</option>
          <option value="failed">Có lỗi</option>
          <option value="running">Đang chạy</option>
        </select>
        <label htmlFor="h-shop" className="sr-only">Trên store</label>
        <select id="h-shop" className="input" style={{ width: "auto" }} value={filter.shop} onChange={(e) => setFilter({ ...filter, shop: e.target.value })}>
          <option value="">Còn trên store</option>
          <option value="active">Active</option>
          <option value="draft">Draft</option>
          <option value="archived">Archived</option>
          <option value="deleted">Đã xoá trên store</option>
          <option value="all">Tất cả (kể cả đã xoá)</option>
        </select>
        <label htmlFor="h-period" className="sr-only">Thời gian</label>
        <select id="h-period" className="input" style={{ width: "auto" }} value={filter.period} onChange={(e) => setFilter({ ...filter, period: e.target.value })}>
          {PERIODS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
        <span className="xs muted" role="status" style={{ marginLeft: "auto" }}>
          {sync.running ? "Đang đồng bộ với Shopify…" : sync.error ? <span className="text-danger">{sync.error}</span> : sync.at ? `Đã đồng bộ với Shopify lúc ${sync.at.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}` : null}
        </span>
        <button type="button" className="btn btn-sm" onClick={syncShop} disabled={sync.running}>Đồng bộ ngay</button>
      </div>

      {rows === null ? (
        !error && <p className="muted">Đang tải…</p>
      ) : rows.length === 0 && !filtering ? (
        <div className="card empty">
          <div className="title">Chưa có lượt đăng nào</div>
          <p className="muted">Sản phẩm bạn đăng sẽ hiện ở đây, kèm trạng thái từng store.</p>
          <Link href="/publish" className="btn btn-primary">Đăng sản phẩm đầu tiên</Link>
        </div>
      ) : (
        <>
          <DataTable
            label="Lịch sử đăng"
            rows={rows}
            rowKey={(r) => r.id}
            onRowClick={(r) => router.push(`/publish/${r.id}`)}
            empty="Không có lượt đăng nào khớp bộ lọc"
            columns={[
              {
                key: "select",
                header: <input type="checkbox" aria-label="Chọn tất cả" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)))} />,
                width: 48,
                render: (r) => (
                  <input type="checkbox" aria-label={`Chọn ${r.title}`} checked={selected.has(r.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(r.id)} />
                ),
              },
              {
                key: "time",
                header: isAdmin ? "Thời gian · người đăng" : "Thời gian",
                width: 170,
                render: (r) => (
                  <>
                    <div className="small" title={new Date(r.createdAt).toLocaleString("vi-VN")}>{when(r.createdAt)}</div>
                    {isAdmin && <div className="xs muted" title={r.createdBy?.name}>{r.createdBy?.name ?? "—"}</div>}
                  </>
                ),
              },
              {
                key: "product",
                header: "Sản phẩm",
                render: (r) => (
                  <div className="row" style={{ gap: 10, flexWrap: "nowrap" }}>
                    {r.thumbnailUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- ảnh riêng tư qua API
                      <img src={r.thumbnailUrl} alt="" className="h-thumb" />
                    ) : (
                      <span className="h-thumb" aria-hidden="true" />
                    )}
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis" }} title={r.title}>{r.title}</div>
                      <div className="xs muted" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                        {r.templateName} · {r.productCode} · {r.variantCount} biến thể · {priceRange(r.priceMin, r.priceMax)}
                      </div>
                    </div>
                  </div>
                ),
              },
              {
                key: "stores",
                header: "Store",
                width: 150,
                render: (r) => (
                  <span title={r.targets.map((t) => `${t.storeName}: ${t.status === "FAILED" ? `lỗi — ${t.error ?? ""}` : t.shopStatus === "DELETED" ? "đã xoá trên store" : (t.shopStatus ?? t.status)}`).join("\n")}>
                    {r.targets.map((t, i) => (
                      <span key={t.id}>
                        {i > 0 && ", "}
                        <span className={t.status === "FAILED" ? "store-failed" : t.shopStatus === "DELETED" ? "store-deleted" : undefined}>{t.storeName}</span>
                      </span>
                    ))}
                  </span>
                ),
              },
              {
                key: "state",
                header: "Trạng thái",
                width: 130,
                render: (r) => {
                  const failed = r.targets.filter((t) => t.status === "FAILED").length;
                  if (r.state !== "SUCCEEDED") {
                    const [cls, label] = STATE_CHIP[r.state];
                    return <span className={`chip ${cls}`}>{r.state === "PARTIAL" ? `${failed} store lỗi` : label}</span>;
                  }
                  // Đăng xong: hiện đúng trạng thái trên Shopify như trong Shopify admin.
                  const st = shopStatuses(r);
                  const kinds = [...new Set(st.map((x) => x.status))];
                  if (kinds.length === 1) {
                    const [cls, label] = SHOP_CHIP[kinds[0]!];
                    return <span className={`chip ${cls}`} title={kinds[0] === "DELETED" ? "Sản phẩm đã bị xoá trên store" : `Trạng thái trên Shopify: ${label}`}>{label}</span>;
                  }
                  return (
                    <span className="chip chip-neutral" title={st.map((x) => `${x.store}: ${SHOP_CHIP[x.status][1]}`).join("\n")}>
                      {kinds.map((k) => SHOP_CHIP[k][1]).join(" · ")}
                    </span>
                  );
                },
              },
              {
                key: "actions",
                header: "Thao tác",
                width: 140,
                actions: true,
                render: (r) => (
                  <>
                    <Link href={`/publish/${r.id}`} className="btn btn-sm" onClick={(e) => e.stopPropagation()}>Chi tiết</Link>
                    <RowMenu
                      label={`Thao tác khác cho ${r.title}`}
                      items={[
                        { label: "Sửa sản phẩm", onSelect: () => router.push(`/publish/${r.id}/edit`), disabled: r.state === "RUNNING" || r.targets.every((t) => t.shopStatus === "DELETED") },
                        ...r.targets.filter((t) => t.adminUrl).map((t) => ({ label: `Mở trong Shopify admin (${t.storeName})`, onSelect: () => window.open(t.adminUrl!, "_blank", "noopener") })),
                      ]}
                    />
                  </>
                ),
              },
            ]}
          />
          {cursor && (
            <div className="row" style={{ justifyContent: "center" }}>
              <button type="button" className="btn" onClick={() => void more()} disabled={loadingMore}>{loadingMore ? "Đang tải…" : "Xem thêm"}</button>
            </div>
          )}
        </>
      )}
    </>
  );
}
