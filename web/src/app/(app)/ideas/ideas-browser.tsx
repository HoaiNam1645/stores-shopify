"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useUser } from "@/components/user-context";
import { api, ApiError } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { MAX_BATCH, useIdeaSelection } from "@/lib/idea-selection";
import { DAY_SALES_HINT, n, priceText, SORTS, type IdeaProduct, type IdeaStore, type IdeaSummary, type IdeaSyncRun } from "@/lib/ideas";
import { BRAND } from "@/lib/brand";

const PER_PAGE = 48;
const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

/** Ảnh CDN TikTok: lỗi thì hiện khung trống thay vì icon ảnh vỡ. */
function Thumb({ src, alt }: { src: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <div className="idea-thumb empty" aria-hidden="true">Không có ảnh</div>;
  // eslint-disable-next-line @next/next/no-img-element -- ảnh CDN TikTok, không qua Image Optimization
  return <img className="idea-thumb" src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}

function SyncBar({ run, isAdmin, onStart, starting }: { run: IdeaSyncRun | null; isAdmin: boolean; onStart: () => void; starting: boolean }) {
  const running = run?.status === "RUNNING";
  const pct = run?.pagesTotal ? Math.round((run.pagesDone / run.pagesTotal) * 100) : 0;
  return (
    <div className="idea-sync">
      <div className="stack" style={{ gap: 2, minWidth: 0 }}>
        <span className="kpi-label">Đồng bộ với Feline</span>
        {running ? (
          <span className="small">Đang kéo trang {run!.pagesDone}{run!.pagesTotal ? `/${run!.pagesTotal}` : ""} · {n(run!.products)} sản phẩm</span>
        ) : run ? (
          <span className="small">
            {run.status === "SUCCEEDED" ? "Xong" : run.status === "PARTIAL" ? "Xong một phần" : "Lỗi"} {timeAgo(run.finishedAt ?? run.startedAt)} · {n(run.products)} sản phẩm
          </span>
        ) : (
          <span className="small muted">Chưa đồng bộ lần nào</span>
        )}
        {running && (
          <div className="idea-progress" role="progressbar" aria-label="Tiến độ đồng bộ" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${Math.max(4, pct)}%` }} />
          </div>
        )}
      </div>
      {isAdmin && (
        <button type="button" className="btn btn-primary" onClick={onStart} disabled={running || starting}>
          {running ? "Đang đồng bộ…" : "Đồng bộ"}
        </button>
      )}
    </div>
  );
}

export function IdeasBrowser() {
  const isAdmin = useUser().role === "ADMIN";
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const filter = {
    q: params.get("q") ?? "",
    storeId: params.get("store") ?? "",
    sort: params.get("sort") ?? "sold_30d",
    onlySold: params.get("sold") === "1",
    page: Math.max(1, Number(params.get("page") ?? 1) || 1),
  };
  const [q, setQ] = useState(filter.q);
  const [summary, setSummary] = useState<IdeaSummary | null>(null);
  const [stores, setStores] = useState<IdeaStore[]>([]);
  const [data, setData] = useState<{ data: IdeaProduct[]; meta: { total: number; lastPage: number } } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState<IdeaSyncRun | null>(null);
  const [starting, setStarting] = useState(false);
  const [tick, setTick] = useState(0);
  const sel = useIdeaSelection();
  const [selNote, setSelNote] = useState<string | null>(null);
  const pick = (p: IdeaProduct) => ({ storeId: p.storeId, productId: p.productId, title: p.title, image: p.image, storeName: p.storeName });
  function toggle(p: IdeaProduct) {
    setSelNote(null);
    if (sel.has(p)) sel.remove([p]);
    else if (sel.add([pick(p)])) setSelNote(`Mỗi lô tối đa ${MAX_BATCH} sản phẩm`);
  }

  /** Bộ lọc nằm trên URL: quay lại từ trang chi tiết vẫn giữ nguyên. */
  function setFilter(patch: Partial<typeof filter>) {
    const next = { ...filter, page: 1, ...patch };
    const sp = new URLSearchParams();
    if (next.q) sp.set("q", next.q);
    if (next.storeId) sp.set("store", next.storeId);
    if (next.sort !== "sold_30d") sp.set("sort", next.sort);
    if (next.onlySold) sp.set("sold", "1");
    if (next.page > 1) sp.set("page", String(next.page));
    router.replace(`${pathname}${sp.size ? `?${sp}` : ""}`, { scroll: patch.page !== undefined });
  }

  useEffect(() => {
    const t = setTimeout(() => q.trim() !== filter.q && setFilter({ q: q.trim() }), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ theo ô tìm
  }, [q]);

  useEffect(() => {
    Promise.all([api<IdeaSummary>("/ideas/summary"), api<{ stores: IdeaStore[] }>("/ideas/stores")])
      .then(([s, st]) => {
        setSummary(s);
        setRun(s.lastRun);
        setStores(st.stores.filter((x) => x.localProducts > 0));
      })
      .catch((err) => setError(errText(err, "Không tải được Ideas")));
  }, [tick]);

  const qs = new URLSearchParams({ sort: filter.sort, page: String(filter.page), perPage: String(PER_PAGE), ...(filter.q ? { q: filter.q } : {}), ...(filter.storeId ? { storeId: filter.storeId } : {}), ...(filter.onlySold ? { minSold: "1" } : {}) }).toString();
  useEffect(() => {
    let cancelled = false;
    api<{ data: IdeaProduct[]; meta: { total: number; lastPage: number } }>(`/ideas/products?${qs}`)
      .then((r) => !cancelled && (setData(r), setError(null)))
      .catch((err) => !cancelled && setError(errText(err, "Không tải được sản phẩm")));
    return () => {
      cancelled = true;
    };
  }, [qs, tick]);

  // Đang đồng bộ: hỏi tiến độ mỗi 1,5 giây; xong thì tải lại số liệu.
  const running = run?.status === "RUNNING";
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      api<{ run: IdeaSyncRun | null }>("/ideas/sync")
        .then(({ run: r }) => {
          setRun(r);
          if (r && r.status !== "RUNNING") setTick((x) => x + 1);
        })
        .catch(() => undefined);
    }, 1500);
    return () => clearInterval(t);
  }, [running]);

  async function startSync() {
    setStarting(true);
    try {
      const { run: r } = await api<{ run: IdeaSyncRun }>("/ideas/sync", { method: "POST" });
      setRun(r);
    } catch (err) {
      setError(errText(err, "Không bắt đầu đồng bộ được"));
    } finally {
      setStarting(false);
    }
  }

  const s = summary;
  const total = data?.meta.total ?? 0;
  const empty = s && s.products === 0;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Ideas TikTok</h1>
          <p className="sub">Sản phẩm đang bán trên các shop TikTok của team {s?.team ?? "G024"} (lấy từ Feline). Dữ liệu lưu tại {BRAND}; bấm Đồng bộ khi cần số mới.</p>
        </div>
      </div>

      <div className="idea-stats">
        <div className="kpi">
          <div className="kpi-label">Sản phẩm</div>
          <div className="kpi-value">{s ? n(s.products) : "—"}</div>
          <div className="xs muted">{s ? `từ ${s.storesWithProducts}/${s.totalStores} shop` : ""}</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Đã bán 30 ngày</div>
          <div className="kpi-value">{s ? n(s.sold30d) : "—"}</div>
          <div className="xs muted" title={DAY_SALES_HINT}>{s ? `7 ngày: ${n(s.sold7d)} · hôm qua: ${n(s.soldYesterday)} · hôm nay: ${n(s.soldToday)}` : ""}</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">{s?.top && !s.top.soldToday ? "Bán chạy nhất hôm qua" : "Bán chạy nhất hôm nay"}</div>
          {s?.top ? (
            <>
              <Link href={`/ideas/${s.top.storeId}/${s.top.productId}`} className="idea-fastest" title={s.top.title} target="_blank" rel="noopener">{s.top.title}</Link>
              <div className="xs muted" title={DAY_SALES_HINT}>Hôm nay: {n(s.top.soldToday)} · Hôm qua: {n(s.top.soldYesterday)}</div>
            </>
          ) : (
            <div className="kpi-value">—</div>
          )}
        </div>
        <SyncBar run={run} isAdmin={isAdmin} onStart={() => void startSync()} starting={starting} />
      </div>

      {run?.status !== "RUNNING" && run?.error && (
        <div role="alert" className="alert alert-warning">
          Lần đồng bộ gần nhất {run.status === "PARTIAL" ? "chỉ xong một phần" : "lỗi"}: {run.error}. {run.status === "PARTIAL" ? "Dữ liệu cũ vẫn giữ nguyên." : ""}
        </div>
      )}
      {error && <div role="alert" className="alert alert-danger">{error}</div>}

      {empty ? (
        <div className="card empty">
          <div className="title">Chưa có sản phẩm</div>
          <p className="muted">{isAdmin ? `Bấm Đồng bộ để kéo sản phẩm TikTok từ Feline về ${BRAND}.` : "Nhờ Admin bấm Đồng bộ để kéo sản phẩm TikTok về."}</p>
        </div>
      ) : (
        <>
          <div className="row idea-filters">
            <label htmlFor="id-q" className="sr-only">Tìm sản phẩm</label>
            <input id="id-q" type="search" className="input" placeholder="Tìm theo tên hoặc product ID" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: "1 1 260px", maxWidth: 380 }} />
            <label htmlFor="id-store" className="sr-only">Shop</label>
            <select id="id-store" className="input" style={{ width: "auto", maxWidth: 280 }} value={filter.storeId} onChange={(e) => setFilter({ storeId: e.target.value })}>
              <option value="">Mọi shop ({stores.length})</option>
              {stores.map((st) => (
                <option key={st.id} value={st.id}>{st.name} · {n(st.localProducts)} SP · bán {n(st.sold30d)}</option>
              ))}
            </select>
            <label htmlFor="id-sort" className="sr-only">Sắp xếp</label>
            <select id="id-sort" className="input" style={{ width: "auto" }} value={filter.sort} onChange={(e) => setFilter({ sort: e.target.value })}>
              {SORTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <label className="check small"><input type="checkbox" checked={filter.onlySold} onChange={(e) => setFilter({ onlySold: e.target.checked })} /> Chỉ sản phẩm có đơn 30 ngày</label>
            <span className="small muted" style={{ marginLeft: "auto" }} aria-live="polite">{data ? `${n(total)} sản phẩm` : ""}</span>
            {data && data.data.length > 0 && (
              data.data.every((p) => sel.has(p)) ? (
                <button type="button" className="btn btn-sm" onClick={() => sel.remove(data.data)}>Bỏ chọn trang này</button>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    const over = sel.add(data.data.map(pick));
                    setSelNote(over ? `Mỗi lô tối đa ${MAX_BATCH} sản phẩm; ${over} sản phẩm chưa được chọn` : null);
                  }}
                >
                  Chọn cả trang
                </button>
              )
            )}
          </div>

          {!data ? (
            <p className="muted">Đang tải…</p>
          ) : data.data.length === 0 ? (
            <div className="card empty">
              <div className="title">Không có sản phẩm khớp bộ lọc</div>
              <button type="button" className="btn" onClick={() => { setQ(""); setFilter({ q: "", storeId: "", onlySold: false }); }}>Xoá bộ lọc</button>
            </div>
          ) : (
            <ul className="idea-grid" aria-label="Sản phẩm">
              {data.data.map((p) => (
                <li key={`${p.storeId}-${p.productId}`} className="idea-cell">
                  <label className="idea-pick" title={sel.has(p) ? "Bỏ chọn" : "Chọn để đăng hàng loạt"}>
                    <input type="checkbox" checked={sel.has(p)} onChange={() => toggle(p)} aria-label={`Chọn ${p.title}`} />
                  </label>
                  <Link href={`/ideas/${p.storeId}/${p.productId}`} className={`idea-card${sel.has(p) ? " selected" : ""}`} target="_blank" rel="noopener">
                    <div className="idea-media">
                      <Thumb src={p.image} alt={p.title} />
                      {(p.soldToday > 0 || p.soldYesterday > 0) && (
                        <span className="idea-badge" title={DAY_SALES_HINT}>Hôm nay {n(p.soldToday)} · Hôm qua {n(p.soldYesterday)}</span>
                      )}
                      {p.published && (
                        <span
                          className={`idea-badge-done${p.published.running && !p.published.stores.length ? " running" : ""}`}
                          title={p.published.stores.length ? `Đã đăng lên ${p.published.stores.join(", ")}` : "Đang đăng lên Shopify"}
                        >
                          {p.published.stores.length ? `Đã đăng · ${p.published.stores.length} store` : p.published.running ? "Đang đăng" : "Đăng lỗi"}
                        </span>
                      )}
                    </div>
                    <div className="idea-body">
                      <span className="idea-title" title={p.title}>{p.title}</span>
                      <span className="xs muted idea-store">{p.storeName}</span>
                      <span className="idea-price">{priceText(p.priceMin, p.priceMax, p.currency)}</span>
                      <span className="idea-sales">
                        <span><b>{n(p.sold30d)}</b> bán 30 ngày</span>
                        <span className="muted">7 ngày: {n(p.sold7d)} · {p.skuCount} SKU</span>
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}

          {data && data.meta.lastPage > 1 && (
            <nav className="row" style={{ justifyContent: "center" }} aria-label="Phân trang">
              <button type="button" className="btn" disabled={filter.page <= 1} onClick={() => setFilter({ page: filter.page - 1 })}>Trước</button>
              <span className="small">Trang {filter.page} / {data.meta.lastPage}</span>
              <button type="button" className="btn" disabled={filter.page >= data.meta.lastPage} onClick={() => setFilter({ page: filter.page + 1 })}>Sau</button>
            </nav>
          )}
        </>
      )}

      {sel.list.length > 0 && (
        <div className="bulk-bar" role="region" aria-label="Sản phẩm đã chọn">
          <div className="bulk-bar-thumbs" aria-hidden="true">
            {sel.list.slice(-4).map((x) => (x.image ? <img key={`${x.storeId}:${x.productId}`} src={x.image} alt="" referrerPolicy="no-referrer" /> : null))}
          </div>
          <span className="small">
            Đã chọn <strong>{sel.list.length}</strong>/{MAX_BATCH} sản phẩm
            {selNote && <span className="muted"> · {selNote}</span>}
          </span>
          <button type="button" className="btn btn-sm" onClick={() => { sel.clear(); setSelNote(null); }}>Bỏ chọn</button>
          <Link href="/publish/bulk" className="btn btn-primary btn-sm">Đăng hàng loạt</Link>
        </div>
      )}
    </>
  );
}
