"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ConfirmDialog } from "@/components/dialogs";
import { useUser } from "@/components/user-context";
import { api, ApiError } from "@/lib/api";
import { crawlLookupHref, crawlQuery, KIND_LABEL, SOURCE_LABEL, type CrawlSummary, type ListIdeaItem } from "@/lib/list-ideas";
import { LIST_IDEAS_STORE, MAX_BATCH, useIdeaSelection, type SelectedIdea } from "@/lib/idea-selection";
import { detailHref } from "@/lib/list-ideas";
import { ArchiveView } from "./archive-view";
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
  const sel = useIdeaSelection();
  const [selNote, setSelNote] = useState<string | null>(null);
  const pick = (p: ListIdeaItem): SelectedIdea => ({ storeId: LIST_IDEAS_STORE, productId: p.listingId, title: p.title, image: p.image, storeName: p.shopName ?? p.shopId, href: detailHref(p) });
  const key0 = (p: ListIdeaItem) => ({ storeId: LIST_IDEAS_STORE, productId: p.listingId });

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
      router.push(`/list-ideas${data?.crawl.source && data.crawl.source !== "market" ? `?source=${data.crawl.source}` : ""}`);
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
          <Link href={`/list-ideas${c.source && c.source !== "market" ? `?source=${c.source}` : ""}`} className="small">← {SOURCE_LABEL[c.source ?? "market"]}</Link>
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
        {items.length > 0 &&
          (items.every((p) => sel.has(key0(p))) ? (
            <button type="button" className="btn btn-sm" onClick={() => sel.remove(items.map(key0))}>Bỏ chọn tất cả</button>
          ) : (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                const over = sel.add(items.map(pick));
                setSelNote(over ? `Mỗi lô tối đa ${MAX_BATCH} sản phẩm: bỏ qua ${over}` : null);
              }}
            >
              Chọn tất cả để đăng
            </button>
          ))}
      </div>
      {items.length === 0 ? (
        <div className="card empty"><div className="title">Không có sản phẩm nào khớp</div></div>
      ) : (
        <ul className="idea-grid" aria-label="Sản phẩm đã cào">
          {items.map((p) => (
            <IdeaCard
              key={p.listingId}
              p={p}
              select={{
                on: sel.has(key0(p)),
                toggle: () => {
                  if (sel.has(key0(p))) sel.remove([key0(p)]);
                  else if (sel.add([pick(p)])) setSelNote(`Mỗi lô tối đa ${MAX_BATCH} sản phẩm`);
                },
              }}
            />
          ))}
        </ul>
      )}
      {sel.list.length > 0 && (
        <div className="bulk-bar" role="region" aria-label="Sản phẩm đã chọn">
          <div className="bulk-bar-thumbs" aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element -- ảnh CDN nguồn */}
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
      <ConfirmDialog open={confirmDelete} title="Xoá lần cào này?" confirmLabel="Xoá" danger pending={deleting} onConfirm={() => void doDelete()} onCancel={() => setConfirmDelete(false)}>
        Xoá “{c.query}” cùng {c.count} sản phẩm đã lưu (sản phẩm còn thuộc lần cào khác thì giữ lại).
      </ConfirmDialog>
    </>
  );
}

type CrawlRow = CrawlSummary & { shopName?: string | null; shopUrl?: string | null };

const host = (u: string | null | undefined) => {
  try {
    return u ? new URL(u).hostname : null;
  } catch {
    return null;
  }
};

/** Các lần cào, mỗi sàn một tab. */
function CrawlList() {
  const router = useRouter();
  const params = useSearchParams();
  const [rows, setRows] = useState<CrawlRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sources = Object.keys(SOURCE_LABEL);
  const archive = params.get("source") === "archive";
  const source = sources.includes(params.get("source") ?? "") ? params.get("source")! : "market";
  const [archiveCount, setArchiveCount] = useState<number | null>(null);

  useEffect(() => {
    api<{ crawls: CrawlRow[] }>("/list-ideas/crawls")
      .then((r) => setRows(r.crawls))
      .catch((err) => setError(errText(err, "Không tải được danh sách")));
    api<{ totals: { cards: number } }>("/board-archive/facets")
      .then((r) => setArchiveCount(r.totals.cards))
      .catch(() => undefined);
  }, []);

  const of = (s: string) => (rows ?? []).filter((r) => (r.source ?? "market") === s);
  const shown = of(source);

  return (
    <>
      <div className="tabs" role="tablist" aria-label="Sàn đã cào">
        {sources.map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            className="tab"
            aria-selected={!archive && s === source}
            onClick={() => router.replace(`/list-ideas${s === "market" ? "" : `?source=${s}`}`)}
          >
            {SOURCE_LABEL[s]}
            {rows && <span className="tab-count">{of(s).length}</span>}
          </button>
        ))}
        <button type="button" role="tab" className="tab" aria-selected={archive} onClick={() => router.replace("/list-ideas?source=archive")}>
          Trello
          {archiveCount !== null && <span className="tab-count">{archiveCount}</span>}
        </button>
      </div>

      {archive ? (
        <ArchiveView />
      ) : error ? (
        <div role="alert" className="alert alert-danger">{error}</div>
      ) : !rows ? (
        <p className="muted" role="status">Đang tải…</p>
      ) : shown.length === 0 ? (
        <div className="card empty">
          <div className="title">Chưa cào gì trên {SOURCE_LABEL[source]}</div>
          <p className="muted">Bấm “Tra cứu”, tìm hoặc dán link rồi “Xác nhận cào” để lưu sản phẩm vào đây.</p>
          <Link href={`/list-ideas?tab=lookup${source === "market" ? "" : `&src=${source}`}`} className="btn btn-primary">Tra cứu</Link>
        </div>
      ) : (
        <ul className="li-crawls" aria-label={`Các lần cào ${SOURCE_LABEL[source]}`}>
          {shown.map((c) => {
            const domain = source === "shopify" ? host(c.shopUrl) : null;
            return (
              <li key={c.id}>
                <Link href={`/list-ideas?tab=saved&crawl=${c.id}`} className="li-crawl-card">
                  <span className="li-crawl-thumbs" aria-hidden="true">
                    {/* eslint-disable-next-line @next/next/no-img-element -- ảnh CDN nguồn */}
                    {(c.thumbs ?? []).slice(0, 4).map((t) => <img key={t} src={t} alt="" loading="lazy" referrerPolicy="no-referrer" />)}
                  </span>
                  <span className="li-crawl-info">
                    <span className="row" style={{ gap: 6, flexWrap: "nowrap", minWidth: 0 }}>
                      <span className="chip chip-neutral">{KIND_LABEL[c.kind]}</span>
                      <strong className="li-crawl-query" title={c.query}>{c.query}</strong>
                    </span>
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
