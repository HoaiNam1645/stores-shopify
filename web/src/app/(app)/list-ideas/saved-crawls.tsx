"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ConfirmDialog } from "@/components/dialogs";
import { useUser } from "@/components/user-context";
import { api, ApiError } from "@/lib/api";
import { crawlLookupHref, crawlQuery, KIND_LABEL, SOURCE_LABEL, type CrawlSummary, type ListIdeaItem } from "@/lib/list-ideas";
import { IdeaCard, ShopCard } from "./list-ideas-browser";

type SavedSort = "position" | "trending" | "favorites" | "reviews30d" | "newest" | "price_asc" | "price_desc";
const SORTS: { value: SavedSort; label: string }[] = [
  { value: "position", label: "Thứ tự lúc cào" },
  { value: "trending", label: "Đang lên (yêu thích/ngày)" },
  { value: "favorites", label: "Yêu thích nhiều nhất" },
  { value: "reviews30d", label: "Đánh giá 30 ngày nhiều nhất" },
  { value: "newest", label: "Mới đăng" },
  { value: "price_asc", label: "Giá thấp đến cao" },
  { value: "price_desc", label: "Giá cao đến thấp" },
];
const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);
const when = (iso: string) => new Date(iso).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" });

function fold(s: string) {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/** Sản phẩm của một lần cào (dữ liệu đã lưu, không gọi nguồn). */
function CrawlView({ id }: { id: string }) {
  const router = useRouter();
  const me = useUser();
  const [data, setData] = useState<{ crawl: CrawlSummary; items: ListIdeaItem[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<SavedSort>("position");
  const [filter, setFilter] = useState("");
  const [recrawl, setRecrawl] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    api<{ crawl: CrawlSummary; items: ListIdeaItem[] }>(`/list-ideas/crawls/${id}`)
      .then((r) => alive && setData(r))
      .catch((err) => alive && setError(errText(err, "Không tải được lần cào")));
    return () => {
      alive = false;
    };
  }, [id, reload]);

  const items = useMemo(() => {
    const f = fold(filter.trim());
    const list = (data?.items ?? []).filter((i) => !f || fold(`${i.title} ${i.shopName ?? ""}`).includes(f));
    const by: Record<SavedSort, ((a: ListIdeaItem, b: ListIdeaItem) => number) | null> = {
      position: null,
      trending: (a, b) => (b.favPerDay ?? 0) - (a.favPerDay ?? 0),
      favorites: (a, b) => b.favorites - a.favorites,
      reviews30d: (a, b) => (b.reviews30d ?? -1) - (a.reviews30d ?? -1),
      newest: (a, b) => (a.ageDays ?? 1e9) - (b.ageDays ?? 1e9),
      price_asc: (a, b) => a.price - b.price,
      price_desc: (a, b) => b.price - a.price,
    };
    const cmp = by[sort];
    return cmp ? [...list].sort(cmp) : list;
  }, [data, sort, filter]);

  async function doRecrawl() {
    if (!data) return;
    setRecrawl(true);
    setError(null);
    try {
      await api("/list-ideas/crawls", { body: { q: crawlQuery(data.crawl), limit: Math.max(1, Math.min(500, data.crawl.count)), withReviews: data.crawl.withReviews } });
      setReload((n) => n + 1);
    } catch (err) {
      setError(errText(err, "Không cào lại được"));
    } finally {
      setRecrawl(false);
    }
  }

  async function doDelete() {
    setDeleting(true);
    try {
      await api(`/list-ideas/crawls/${id}`, { method: "DELETE" });
      router.push("/list-ideas?tab=saved");
    } catch (err) {
      setError(errText(err, "Không xoá được"));
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  if (error && !data) return <div role="alert" className="alert alert-danger">{error}</div>;
  if (!data) return <p className="muted" role="status">Đang tải…</p>;
  const c = data.crawl;
  const canDelete = me.role === "ADMIN" || c.createdBy?.id === me.id;

  return (
    <>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div style={{ minWidth: 0 }}>
          <Link href="/list-ideas?tab=saved" className="small">← Các lần cào</Link>
          <h2 className="li-crawl-title">
            <span className={`li-src li-src-${c.source ?? "market"}`}>{SOURCE_LABEL[c.source ?? "market"]}</span>
            <span className="chip chip-neutral">{KIND_LABEL[c.kind]}</span> {c.query}
          </h2>
          <p className="small muted">
            {c.count} sản phẩm đã lưu{c.kind !== "listing" ? ` (nguồn có ${c.total.toLocaleString("vi-VN")})` : ""} · cào lúc {when(c.crawledAt)}
            {c.createdBy ? ` bởi ${c.createdBy.name}` : ""}
            {c.withReviews ? " · kèm đánh giá" : ""}
          </p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {crawlLookupHref(c) && <Link className="btn btn-sm" href={crawlLookupHref(c)!}>{c.source === "shopify" ? "Mở store để cào lại" : "Tra cứu lại"}</Link>}
          {c.source !== "shopify" && <button type="button" className="btn btn-sm" onClick={() => void doRecrawl()} disabled={recrawl}>{recrawl ? "Đang cào lại…" : "Cào lại"}</button>}
          {canDelete && <button type="button" className="btn btn-sm btn-danger" onClick={() => setConfirmDelete(true)}>Xoá</button>}
        </div>
      </div>
      {error && <div role="alert" className="alert alert-danger">{error}</div>}
      {c.shop && <ShopCard shop={c.shop} />}
      <div className="row li-saved-filters">
        <label htmlFor="li-filter" className="sr-only">Lọc theo tên</label>
        <input id="li-filter" type="search" className="input" placeholder="Lọc theo tên sản phẩm hoặc shop" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ flex: "1 1 240px", maxWidth: 360 }} />
        <label htmlFor="li-saved-sort" className="sr-only">Sắp xếp</label>
        <select id="li-saved-sort" className="input" style={{ width: "auto" }} value={sort} onChange={(e) => setSort(e.target.value as SavedSort)}>
          {SORTS.map((s) => <option key={s.value} value={s.value} disabled={s.value === "reviews30d" && !c.withReviews}>{s.label}</option>)}
        </select>
        <span className="small muted">{items.length} sản phẩm</span>
      </div>
      {items.length === 0 ? (
        <div className="card empty"><div className="title">Không có sản phẩm nào khớp</div></div>
      ) : (
        <ul className="idea-grid" aria-label="Sản phẩm đã cào">
          {items.map((p) => <IdeaCard key={p.listingId} p={p} />)}
        </ul>
      )}
      <ConfirmDialog open={confirmDelete} title="Xoá lần cào này?" confirmLabel="Xoá" danger pending={deleting} onConfirm={() => void doDelete()} onCancel={() => setConfirmDelete(false)}>
        Xoá “{c.query}” cùng {c.count} sản phẩm đã lưu (sản phẩm còn thuộc lần cào khác thì giữ lại).
      </ConfirmDialog>
    </>
  );
}

type ListSortKey = "recent" | "count" | "name";
type CrawlRow = CrawlSummary & { shopName?: string | null; shopUrl?: string | null };

const host = (u: string | null | undefined) => {
  try {
    return u ? new URL(u).hostname : null;
  } catch {
    return null;
  }
};

/** Danh sách các lần cào của mọi sàn: lọc theo sàn, loại, tên; sắp xếp. */
function CrawlList() {
  const router = useRouter();
  const params = useSearchParams();
  const [rows, setRows] = useState<CrawlRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const source = params.get("source") ?? "";
  const kind = params.get("kind") ?? "";
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<ListSortKey>("recent");

  useEffect(() => {
    api<{ crawls: CrawlRow[] }>("/list-ideas/crawls")
      .then((r) => setRows(r.crawls))
      .catch((err) => setError(errText(err, "Không tải được danh sách")));
  }, []);

  function setFilter(next: { source?: string; kind?: string }) {
    const p = new URLSearchParams({ tab: "saved" });
    const s = next.source ?? source;
    const k = next.kind ?? kind;
    if (s) p.set("source", s);
    if (k) p.set("kind", k);
    router.replace(`/list-ideas?${p}`);
  }

  const shown = useMemo(() => {
    const f = fold(q.trim());
    const list = (rows ?? []).filter(
      (r) => (!source || (r.source ?? "market") === source) && (!kind || r.kind === kind) && (!f || fold(`${r.query} ${r.shopName ?? ""} ${host(r.shopUrl) ?? ""}`).includes(f)),
    );
    if (sort === "count") list.sort((a, b) => b.count - a.count);
    if (sort === "name") list.sort((a, b) => a.query.localeCompare(b.query));
    return list;
  }, [rows, source, kind, q, sort]);

  if (error) return <div role="alert" className="alert alert-danger">{error}</div>;
  if (!rows) return <p className="muted" role="status">Đang tải…</p>;
  if (!rows.length) {
    return (
      <div className="card empty">
        <div className="title">Chưa cào gì</div>
        <p className="muted">Ở tab Tra cứu, chọn sàn, tìm từ khoá hoặc dán link rồi bấm “Xác nhận cào” để lưu sản phẩm vào đây.</p>
        <Link href="/list-ideas?tab=lookup" className="btn btn-primary">Mở Tra cứu</Link>
      </div>
    );
  }

  const sources = Object.keys(SOURCE_LABEL);
  const bySource = (s: string) => rows.filter((r) => (r.source ?? "market") === s);
  const inSource = rows.filter((r) => !source || (r.source ?? "market") === source);
  const kinds = (["search", "shop", "collection", "listing"] as const).filter((k) => inSource.some((r) => r.kind === k));

  return (
    <>
      <dl className="li-overview" aria-label="Tổng quan">
        {sources.map((s) => {
          const list = bySource(s);
          return (
            <div key={s} className={`li-ov li-src-${s}`}>
              <dt>{SOURCE_LABEL[s]}</dt>
              <dd>
                <strong>{list.length}</strong> lần cào · <strong>{list.reduce((n, r) => n + r.count, 0).toLocaleString("vi-VN")}</strong> sản phẩm
              </dd>
            </div>
          );
        })}
      </dl>

      <div className="row li-saved-filters">
        <label htmlFor="li-fsrc" className="sr-only">Sàn</label>
        <select id="li-fsrc" className="input" style={{ width: "auto" }} value={source} onChange={(e) => setFilter({ source: e.target.value, kind: "" })}>
          <option value="">Mọi sàn ({rows.length})</option>
          {sources.map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]} ({bySource(s).length})</option>)}
        </select>
        <label htmlFor="li-kind" className="sr-only">Loại</label>
        <select id="li-kind" className="input" style={{ width: "auto" }} value={kind} onChange={(e) => setFilter({ kind: e.target.value })}>
          <option value="">Mọi loại ({inSource.length})</option>
          {kinds.map((k) => <option key={k} value={k}>{KIND_LABEL[k]} ({inSource.filter((r) => r.kind === k).length})</option>)}
        </select>
        <label htmlFor="li-fq" className="sr-only">Tìm lần cào</label>
        <input id="li-fq" type="search" className="input" placeholder="Tìm theo từ khoá, tên shop, tên miền" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: "1 1 220px", maxWidth: 320 }} />
        <label htmlFor="li-fsort" className="sr-only">Sắp xếp</label>
        <select id="li-fsort" className="input" style={{ width: "auto" }} value={sort} onChange={(e) => setSort(e.target.value as ListSortKey)}>
          <option value="recent">Cào gần đây</option>
          <option value="count">Nhiều sản phẩm nhất</option>
          <option value="name">Theo tên</option>
        </select>
      </div>

      {shown.length === 0 ? (
        <div className="card empty"><div className="title">Không có lần cào nào khớp bộ lọc</div></div>
      ) : (
        <ul className="li-crawls" aria-label="Các lần cào">
          {shown.map((c) => {
            const src = c.source ?? "market";
            const domain = src === "shopify" ? host(c.shopUrl) : null;
            return (
              <li key={c.id}>
                <Link href={`/list-ideas?tab=saved&crawl=${c.id}`} className="li-crawl-card">
                  <span className="li-crawl-thumbs" aria-hidden="true">
                    {/* eslint-disable-next-line @next/next/no-img-element -- ảnh CDN nguồn */}
                    {(c.thumbs ?? []).slice(0, 4).map((t) => <img key={t} src={t} alt="" loading="lazy" referrerPolicy="no-referrer" />)}
                  </span>
                  <span className="li-crawl-info">
                    <span className="row" style={{ gap: 6 }}>
                      <span className={`li-src li-src-${src}`}>{SOURCE_LABEL[src] ?? src}</span>
                      <span className="chip chip-neutral">{KIND_LABEL[c.kind]}</span>
                    </span>
                    <strong className="li-crawl-query" title={c.query}>{c.query}</strong>
                    {domain && <span className="xs muted li-crawl-query">{domain}</span>}
                    <span className="small">
                      {c.count.toLocaleString("vi-VN")} sản phẩm{c.kind !== "listing" && c.total > c.count ? ` / ${c.total.toLocaleString("vi-VN")}` : ""}
                      {c.withReviews ? " · kèm đánh giá" : ""}
                    </span>
                    <span className="xs muted">{when(c.crawledAt)}{c.createdBy ? ` · ${c.createdBy.name}` : ""}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export function SavedCrawls() {
  const id = useSearchParams().get("crawl");
  return id ? <CrawlView key={id} id={id} /> : <CrawlList />;
}
