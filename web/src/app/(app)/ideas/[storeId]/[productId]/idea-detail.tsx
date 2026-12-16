"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { DataTable } from "@/components/data-table";
import { CopyButton } from "@/components/dialogs";
import { api, ApiError } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { DAY_SALES_HINT, n, priceText, type IdeaDetail as Detail, type IdeaListing, type IdeaVariant } from "@/lib/ideas";
import { TARGET_LABEL } from "@/lib/listing-types";
import { BRAND } from "@/lib/brand";

const PAGE = 25;

function Gallery({ images, title }: { images: string[]; title: string }) {
  const [i, setI] = useState(0);
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const list = images.filter((src) => !broken.has(src));
  const cur = Math.min(i, Math.max(0, list.length - 1));
  if (!list.length) return <div className="idea-gallery-main empty">Không có ảnh</div>;
  const go = (d: number) => setI((cur + d + list.length) % list.length);
  return (
    <div className="idea-gallery" onKeyDown={(e) => (e.key === "ArrowRight" ? go(1) : e.key === "ArrowLeft" ? go(-1) : undefined)}>
      <div className="idea-gallery-main">
        {/* eslint-disable-next-line @next/next/no-img-element -- ảnh CDN TikTok */}
        <img src={list[cur]} alt={`${title} – ảnh ${cur + 1}/${list.length}`} referrerPolicy="no-referrer" onError={() => setBroken((b) => new Set(b).add(list[cur]!))} />
        {list.length > 1 && (
          <>
            <button type="button" className="gal-nav prev" aria-label="Ảnh trước" onClick={() => go(-1)}>‹</button>
            <button type="button" className="gal-nav next" aria-label="Ảnh sau" onClick={() => go(1)}>›</button>
            <span className="gal-count">{cur + 1}/{list.length}</span>
          </>
        )}
      </div>
      {list.length > 1 && (
        <div className="idea-thumbs" role="list" aria-label="Ảnh sản phẩm">
          {list.map((src, k) => (
            <button key={src} type="button" role="listitem" className={k === cur ? "on" : undefined} aria-label={`Xem ảnh ${k + 1}`} aria-current={k === cur} onClick={() => setI(k)}>
              {/* eslint-disable-next-line @next/next/no-img-element -- ảnh CDN TikTok */}
              <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken((b) => new Set(b).add(src))} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Variants({ d }: { d: Detail }) {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [q, setQ] = useState("");
  const [sortSold, setSortSold] = useState(true);
  const [page, setPage] = useState(0);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = d.variants.filter((v) => Object.entries(filters).every(([k, val]) => !val || v.options[k] === val) && (!needle || (v.sku ?? "").toLowerCase().includes(needle) || v.sku_id.includes(needle)));
    return sortSold ? [...list].sort((a, b) => b.sold_30d - a.sold_30d) : list;
  }, [d.variants, filters, q, sortSold]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const cur = Math.min(page, pages - 1);
  const sold = d.variants.filter((v) => v.sold_30d > 0).length;

  return (
    <section className="stack" aria-labelledby="iv-h" style={{ gap: 12 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 id="iv-h">Biến thể <span className="muted small">({n(d.variants.length)} · {n(sold)} có đơn 30 ngày)</span></h2>
        <div className="row" style={{ gap: 8 }}>
          {d.options.map((o) => (
            <span key={o.name}>
              <label htmlFor={`iv-${o.name}`} className="sr-only">Lọc {o.name}</label>
              <select id={`iv-${o.name}`} className="input input-sm" style={{ width: "auto" }} value={filters[o.name] ?? ""} onChange={(e) => { setFilters({ ...filters, [o.name]: e.target.value }); setPage(0); }}>
                <option value="">Mọi {o.name}</option>
                {o.values.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </span>
          ))}
          <label htmlFor="iv-q" className="sr-only">Tìm SKU</label>
          <input id="iv-q" type="search" className="input input-sm" placeholder="Tìm SKU" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} style={{ width: 160 }} />
          <label className="check small"><input type="checkbox" checked={sortSold} onChange={(e) => setSortSold(e.target.checked)} /> Bán nhiều trước</label>
        </div>
      </div>
      <DataTable
        label="Biến thể"
        rows={rows.slice(cur * PAGE, cur * PAGE + PAGE)}
        rowKey={(v: IdeaVariant) => v.sku_id}
        empty="Không có biến thể khớp bộ lọc"
        columns={[
          ...d.options.map((o, i) => ({ key: `o${i}`, header: o.name, ...(i < d.options.length - 1 || d.options.length > 1 ? { width: 130 } : {}), render: (v: IdeaVariant) => v.options[o.name] ?? "—" })),
          { key: "sku", header: "SKU", width: 150, render: (v: IdeaVariant) => <span className="mono" title={`SKU ID ${v.sku_id}`}>{v.sku || "—"}</span> },
          { key: "price", header: "Giá", width: 90, render: (v: IdeaVariant) => priceText(v.price, v.price, d.currency) },
          { key: "cmp", header: "Giá gạch", width: 90, muted: true, render: (v: IdeaVariant) => (v.compare_at_price ? priceText(v.compare_at_price, v.compare_at_price, d.currency) : "—") },
          { key: "inv", header: "Tồn kho", width: 80, render: (v: IdeaVariant) => (v.inventory === null ? "—" : n(v.inventory)) },
          { key: "sold", header: "Bán 30 ngày", width: 100, render: (v: IdeaVariant) => (v.sold_30d ? <strong>{n(v.sold_30d)}</strong> : <span className="muted">0</span>) },
        ]}
      />
      {pages > 1 && (
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span className="xs muted">{cur * PAGE + 1}–{Math.min(rows.length, (cur + 1) * PAGE)} / {n(rows.length)}</span>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className="btn btn-sm" onClick={() => setPage(cur - 1)} disabled={cur === 0}>Trước</button>
            <button type="button" className="btn btn-sm" onClick={() => setPage(cur + 1)} disabled={cur >= pages - 1}>Sau</button>
          </div>
        </div>
      )}
    </section>
  );
}

export function IdeaDetail() {
  const { storeId, productId } = useParams<{ storeId: string; productId: string }>();
  const router = useRouter();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [listings, setListings] = useState<IdeaListing[]>([]);

  useEffect(() => {
    api<{ product: Detail; listings: IdeaListing[] }>(`/ideas/products/${storeId}/${productId}`)
      .then((r) => {
        setD(r.product);
        setListings(r.listings ?? []);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được sản phẩm"));
  }, [storeId, productId]);

  async function refresh() {
    setRefreshing(true);
    try {
      const r = await api<{ product: Detail }>(`/ideas/products/${storeId}/${productId}/refresh`, { method: "POST" });
      setD(r.product);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không làm mới được");
    } finally {
      setRefreshing(false);
    }
  }

  const back = (
    <Link href="/ideas" className="small" onClick={(e) => { if (window.history.length > 1) { e.preventDefault(); router.back(); } }}>← Ideas</Link>
  );
  if (error && !d) return <div className="stack">{back}<div role="alert" className="alert alert-danger">{error}</div></div>;
  if (!d) return <div className="stack">{back}<p className="muted">Đang tải chi tiết (lần đầu lấy từ Feline)…</p></div>;

  const p = d.package;
  const dims = p && (p.length || p.width || p.height) ? `${p.length ?? "?"} × ${p.width ?? "?"} × ${p.height ?? "?"} ${p.unit === "CENTIMETER" ? "cm" : (p.unit ?? "").toLowerCase()}` : null;

  return (
    <>
      <div className="stack" style={{ gap: 8 }}>
        {back}
        <div className="page-head">
          <div style={{ minWidth: 0 }}>
            <h1 className="idea-h1">{d.title}</h1>
            <p className="sub row" style={{ gap: 8 }}>
              <span>{d.storeName}</span>
              <span className="muted">·</span>
              <span className="mono small">{d.productId}</span>
              <CopyButton value={d.productId} label="Sao chép ID" />
              <span className={`chip ${d.status === "ACTIVATE" ? "chip-success" : "chip-neutral"}`}>{d.status === "ACTIVATE" ? "Đang bán" : d.status}</span>
            </p>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn" onClick={() => void refresh()} disabled={refreshing}>{refreshing ? "Đang lấy từ TikTok…" : "Làm mới từ TikTok"}</button>
            <Link href={`/publish?idea=${d.storeId}:${d.productId}`} className="btn btn-primary">Đăng lên Shopify</Link>
          </div>
        </div>
      </div>

      {listings.length > 0 && (
        <section className="card" aria-labelledby="h-listed" style={{ gap: 10 }}>
          <h2 id="h-listed">Đã đăng lên Shopify ({listings.length})</h2>
          <ul className="idea-listings">
            {listings.map((l, i) => (
              <li key={l.id ?? i}>
                {l.id ? <Link href={`/publish/${l.id}`}>{l.title}</Link> : <span>{l.title}</span>}
                <span className="small muted">
                  {l.templateName} · {l.targets.map((t) => `${t.storeName} (${TARGET_LABEL[t.status].toLowerCase()})`).join(", ")} · {new Date(l.createdAt).toLocaleString("vi-VN")}
                  {l.createdBy ? ` · ${l.createdBy}` : ""}
                  {!l.id ? " · lượt đăng của người khác" : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {error && <div role="alert" className="alert alert-danger">{error}</div>}
      {d.warnings.length > 0 && (
        <div role="status" className="alert alert-warning" style={{ flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
          {d.warnings.map((w) => <span key={w}>{w}</span>)}
        </div>
      )}

      <div className="idea-top">
        <Gallery images={d.images} title={d.title} />
        <div className="stack" style={{ gap: 16, minWidth: 0 }}>
          <section className="card" aria-label="Giá và số bán" style={{ gap: 14 }}>
            <div className="idea-bigprice">{priceText(d.priceMin, d.priceMax, d.currency)}</div>
            <div className="idea-kpis">
              <div title={DAY_SALES_HINT}><span className="kpi-label">Hôm nay</span><strong>{n(d.sales.soldToday)}</strong></div>
              <div title={DAY_SALES_HINT}><span className="kpi-label">Hôm qua</span><strong>{n(d.sales.soldYesterday)}</strong></div>
              <div><span className="kpi-label">Bán 30 ngày</span><strong>{n(d.sales.sold30d)}</strong></div>
              <div><span className="kpi-label">Bán 7 ngày</span><strong>{n(d.sales.sold7d)}</strong></div>
              <div><span className="kpi-label">Đơn 30 ngày</span><strong>{n(d.sales.orders30d)}</strong></div>
            </div>
          </section>
          <section className="card" aria-labelledby="ii-h" style={{ gap: 12 }}>
            <h2 id="ii-h">Thông tin</h2>
            <dl className="dl idea-dl">
              <div><dt>Danh mục</dt><dd>{d.category?.name ?? "—"}</dd></div>
              <div><dt>Thương hiệu</dt><dd>{d.brand || "—"}</dd></div>
              <div><dt>Biến thể</dt><dd>{n(d.variants.length)}</dd></div>
              <div><dt>Tồn kho tổng</dt><dd>{n(d.inventory)}</dd></div>
              <div><dt>Cân nặng</dt><dd>{p?.weight_grams ? `${n(p.weight_grams)} g` : "—"}</dd></div>
              <div><dt>Kích thước gói</dt><dd>{dims ?? "—"}</dd></div>
            </dl>
            <div className="stack" style={{ gap: 10 }}>
              {d.options.map((o) => (
                <div key={o.name}>
                  <div className="kpi-label" style={{ marginBottom: 6 }}>{o.name} ({o.values.length})</div>
                  <div className="row" style={{ gap: 6 }}>
                    {o.values.map((v) => <span key={v} className="chip chip-neutral">{v}</span>)}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>

      <Variants d={d} />

      <div className="an-grid-2 even" style={{ alignItems: "start" }}>
        <section className="card" aria-labelledby="id-desc">
          <h2 id="id-desc">Mô tả</h2>
          {d.descriptionHtml ? (
            // Mô tả đã được làm sạch ở máy chủ (bỏ script, sự kiện, style, liên kết).
            <div className="idea-desc" dangerouslySetInnerHTML={{ __html: d.descriptionHtml }} />
          ) : (
            <p className="muted small">Không có mô tả</p>
          )}
        </section>
        <section className="card" aria-labelledby="id-size">
          <h2 id="id-size">Bảng size</h2>
          {d.sizeChart ? (
            // eslint-disable-next-line @next/next/no-img-element -- ảnh CDN TikTok
            <img src={d.sizeChart} alt="Bảng size" className="idea-sizechart" referrerPolicy="no-referrer" />
          ) : (
            <p className="muted small">Sản phẩm không có bảng size riêng trên TikTok</p>
          )}
        </section>
      </div>

      <p className="xs muted">
        Feline đồng bộ với TikTok: {d.felineSyncedAt ? formatDateTime(d.felineSyncedAt) : "—"} · Lưu tại {BRAND}: {d.fetchedAt ? formatDateTime(d.fetchedAt) : "—"}
      </p>
    </>
  );
}
