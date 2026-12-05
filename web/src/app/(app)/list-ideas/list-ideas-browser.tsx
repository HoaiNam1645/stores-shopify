"use client";

import { usePreview } from "@/components/image-preview";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api";
import { ageText, detailHref, money, SOURCE_LABEL, type CrawlSummary, type ListIdeaItem, type ListIdeaShop, type ListLookup, type ListSort } from "@/lib/list-ideas";
import { StoreLookup } from "./store-lookup";
import { SavedCrawls } from "./saved-crawls";

/** Sắp xếp: hỏi nguồn theo liên quan/mới/giá; "đang lên" và "yêu thích" sắp lại các sản phẩm đã tải. */
type ViewSort = ListSort | "trending" | "favorites";
const SORTS: { value: ViewSort; label: string }[] = [
  { value: "relevance", label: "Liên quan nhất" },
  { value: "trending", label: "Đang lên (yêu thích/ngày)" },
  { value: "favorites", label: "Yêu thích nhiều nhất" },
  { value: "newest", label: "Mới đăng" },
  { value: "price_asc", label: "Giá thấp đến cao" },
  { value: "price_desc", label: "Giá cao đến thấp" },
];
const serverSort = (s: ViewSort): ListSort | undefined => (s === "trending" || s === "favorites" ? undefined : s);
const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);
const LIMITS = [48, 100, 200, 500];

function Thumb({ src, alt }: { src: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <div className="idea-thumb empty" aria-hidden="true">Không có ảnh</div>;
  // eslint-disable-next-line @next/next/no-img-element -- ảnh CDN nguồn
  return <img className="idea-thumb" src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}

export function ShopCard({ shop, showAll }: { shop: ListIdeaShop; showAll?: boolean }) {
  return (
    <section className="card li-shop" aria-label={`Shop ${shop.name}`}>
      <div className="li-shop-head">
        {/* eslint-disable-next-line @next/next/no-img-element -- ảnh CDN nguồn */}
        {shop.iconUrl ? <img src={shop.iconUrl} alt="" className="li-shop-icon" referrerPolicy="no-referrer" /> : <span className="li-shop-icon" aria-hidden="true" />}
        <div style={{ minWidth: 0 }}>
          <h2 className="li-shop-name">{shop.name}</h2>
          {shop.title && <p className="small muted li-shop-title">{shop.title}</p>}
        </div>
      </div>
      {shop.source === "shopify" ? (
        <dl className="li-kpis">
          <div><dt>Sàn</dt><dd>Shopify</dd></div>
          <div><dt>Sản phẩm đang bán</dt><dd>{shop.activeCount ? shop.activeCount.toLocaleString("vi-VN") : "—"}</dd></div>
          <div><dt>Tiền tệ</dt><dd>{shop.currency ?? "—"}</dd></div>
          <div><dt>Tên miền</dt><dd className="li-domain">{shop.url ? new URL(shop.url).hostname : "—"}</dd></div>
        </dl>
      ) : (
      <dl className="li-kpis">
        <div><dt>Đã bán (cả shop)</dt><dd>{shop.soldCount.toLocaleString("vi-VN")}</dd></div>
        <div><dt>Đánh giá</dt><dd>{shop.reviewCount.toLocaleString("vi-VN")}{shop.reviewAverage ? ` · ${shop.reviewAverage.toFixed(1)}★` : ""}</dd></div>
        <div><dt>Đang bán</dt><dd>{shop.activeCount.toLocaleString("vi-VN")} sản phẩm</dd></div>
        <div><dt>Mở shop</dt><dd>{ageText(shop.ageDays)}</dd></div>
      </dl>
      )}
      <div className="row" style={{ gap: 8 }}>
        {showAll && (
          <Link className="btn btn-sm" href={shop.source === "shopify" && shop.url ? `/list-ideas?tab=lookup&src=shopify&q=${encodeURIComponent(shop.url)}` : `/list-ideas?q=${encodeURIComponent(`/shop/${shop.name}`)}`}>
            Xem mọi sản phẩm của shop
          </Link>
        )}
        {shop.url && <a className="btn btn-sm" href={shop.url} target="_blank" rel="noreferrer noopener">Mở trang gốc ↗</a>}
      </div>
    </section>
  );
}

/** select: có khi sản phẩm đã lưu (đăng được): ô chọn để đăng hàng loạt và nút đăng lẻ. */
export function IdeaCard({ p, select }: { p: ListIdeaItem; select?: { on: boolean; toggle: () => void } }) {
  const preview = usePreview();
  return (
    <li className="idea-cell">
      {select && (
        <>
          <label className="idea-pick" title={select.on ? "Bỏ chọn" : "Chọn để đăng hàng loạt"}>
            <input type="checkbox" checked={select.on} onChange={select.toggle} aria-label={`Chọn ${p.title}`} />
          </label>
          <Link className="btn btn-sm li-publish" href={`/publish?idea=0:${p.listingId}`} aria-label={`Đăng ${p.title}`}>Đăng</Link>
        </>
      )}
      <Link
        href={detailHref(p)}
        className={`idea-card${select?.on ? " selected" : ""}`}
        target="_blank"
        rel="noopener"
        onClick={(e) => {
          // Bấm vào ảnh: xem ảnh phóng to; bấm phần chữ: mở trang chi tiết.
          if (p.image && (e.target as HTMLElement).closest(".idea-media")) {
            e.preventDefault();
            preview.open([{ src: p.image, alt: p.title, caption: p.title }]);
          }
        }}
      >
        <div className={p.image ? "idea-media zoomable" : "idea-media"} title={p.image ? "Xem ảnh" : undefined}>
          <Thumb src={p.image} alt={p.title} />
          {p.favPerDay !== null && p.favPerDay >= 0.5 && <span className="idea-badge">+{p.favPerDay >= 10 ? Math.round(p.favPerDay) : p.favPerDay.toFixed(1)} ♥/ngày</span>}
        </div>
        <div className="idea-body">
          <span className="idea-title" title={p.title}>{p.title}</span>
          <span className="xs muted idea-store">{p.shopName ?? "—"}</span>
          <span className="idea-price">
            {money(p.price, p.currency)}
            {p.priceMax && p.priceMax > p.price ? ` – ${money(p.priceMax, p.currency)}` : ""}
            {p.compareAt ? <s className="small muted" style={{ fontWeight: 400, marginLeft: 6 }}>{money(p.compareAt, p.currency)}</s> : null}
          </span>
          <span className="idea-sales">
            {p.source === "shopify" ? (
              <span><b>{p.variantCount ?? 1}</b> biến thể{p.productType ? ` · ${p.productType}` : ""}</span>
            ) : (
              <span><b>{p.favorites.toLocaleString("vi-VN")}</b> yêu thích{p.reviews30d !== null ? <> · <b>{p.reviews30d}</b> đánh giá 30 ngày</> : null}</span>
            )}
            <span className="muted">Đăng {ageText(p.ageDays)} trước{p.personalizable ? " · cá nhân hoá" : ""}</span>
          </span>
        </div>
      </Link>
      {preview.node}
    </li>
  );
}

/** Kết quả tra cứu chỉ để xem; bấm xác nhận mới cào và lưu. */
function CrawlBar({ res, q, sort, onDone }: { res: ListLookup; q: string; sort: ViewSort; onDone: (c: CrawlSummary) => void }) {
  const single = res.kind === "listing";
  const cap = Math.min(res.total, 500);
  const options = [...new Set([...LIMITS.filter((n) => n < cap), cap])];
  const [limit, setLimit] = useState(Math.min(100, cap));
  const [withReviews, setWithReviews] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<CrawlSummary | null>(null);
  const n = single ? 1 : limit;

  async function crawl() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ crawl: CrawlSummary }>("/list-ideas/crawls", { body: { q, limit: n, withReviews, ...(serverSort(sort) ? { sort: serverSort(sort) } : {}) } });
      setDone(r.crawl);
      onDone(r.crawl);
    } catch (err) {
      setError(errText(err, "Không cào được"));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div role="status" className="alert alert-success li-crawlbar">
        <span>{single ? <>Đã cào và lưu sản phẩm kèm toàn bộ đánh giá (nội dung, ảnh).</> : <>Đã cào và lưu <strong>{done.count}</strong> sản phẩm{done.withReviews ? " (kèm đánh giá)" : ""}.</>}</span>
        <Link className="btn btn-sm" href={`/list-ideas?tab=saved&crawl=${done.id}`}>Xem trong Đã cào</Link>
      </div>
    );
  }
  return (
    <section className="card li-crawlbar" aria-label="Cào dữ liệu">
      <div className="small">
        <strong>Đang xem, chưa lưu.</strong>{" "}
        {res.saved ? (
          <>
            Đã cào {res.saved.count} sản phẩm lúc {new Date(res.saved.crawledAt).toLocaleString("vi-VN")} ·{" "}
            <Link href={`/list-ideas?tab=saved&crawl=${res.saved.id}`}>Xem bản đã cào</Link>. Cào lại sẽ cập nhật bản đó.
          </>
        ) : (
          "Muốn lưu lại để xem sau và dùng tiếp thì xác nhận cào."
        )}
      </div>
      <div className="row" style={{ gap: 10 }}>
        {!single && (
          <>
            <label htmlFor="li-limit" className="small muted">Số sản phẩm</label>
            <select id="li-limit" className="input input-sm" style={{ width: "auto" }} value={limit} disabled={busy} onChange={(e) => setLimit(Number(e.target.value))}>
              {options.map((x) => <option key={x} value={x}>{x === res.total ? `Tất cả (${x})` : x}</option>)}
            </select>
          </>
        )}
        {single ? (
          <span className="small muted">Kèm toàn bộ đánh giá (nội dung, ảnh)</span>
        ) : (
          <label className="check small">
            <input type="checkbox" checked={withReviews} disabled={busy} onChange={(e) => setWithReviews(e.target.checked)} /> Kèm đánh giá 30 ngày (chậm hơn)
          </label>
        )}
        <button type="button" className="btn btn-primary btn-sm" disabled={busy || n === 0} onClick={() => void crawl()}>
          {busy ? `Đang cào ${n} sản phẩm…` : single ? "Xác nhận cào sản phẩm này" : `Xác nhận cào ${n} sản phẩm`}
        </button>
      </div>
      {busy && n > 100 && <span className="xs muted">Có thể mất vài chục giây.</span>}
      {error && <span role="alert" className="small text-danger">{error}</span>}
    </section>
  );
}

/** Chọn sàn: đổi sàn thì xoá ô tra cứu cũ. */
export function SourceSelect({ value }: { value: string }) {
  const router = useRouter();
  return (
    <>
      <label htmlFor="li-src" className="sr-only">Sàn</label>
      <select id="li-src" className="input" style={{ width: "auto" }} value={value} onChange={(e) => router.push(`/list-ideas?tab=lookup${e.target.value === "market" ? "" : `&src=${e.target.value}`}`)}>
        {Object.entries(SOURCE_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
    </>
  );
}

function Lookup() {
  const params = useSearchParams();
  return params.get("src") === "shopify" ? <StoreLookup /> : <MarketLookup />;
}

function MarketLookup() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const q = params.get("q") ?? "";
  const sort = (params.get("sort") as ViewSort | null) ?? "relevance";
  const [text, setText] = useState(q);
  const [data, setData] = useState<{ key: string; res: ListLookup } | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [more, setMore] = useState(false);
  const key = `${q}|${serverSort(sort) ?? ""}`;

  useEffect(() => {
    if (!q) return;
    let alive = true;
    api<ListLookup>("/list-ideas/lookup", { body: { q, ...(serverSort(sort) ? { sort: serverSort(sort) } : {}) } })
      .then((res) => alive && setData({ key, res }))
      .catch((err) => alive && setError({ key, message: errText(err, "Không tra cứu được") }));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key gồm q và sort phía nguồn
  }, [key]);

  const res = data?.key === key ? data.res : null;
  const err = error?.key === key ? error.message : null;
  const loading = !!q && !res && !err;

  const items = useMemo(() => {
    const list = [...(res?.items ?? [])];
    if (sort === "trending") list.sort((a, b) => (b.favPerDay ?? 0) - (a.favPerDay ?? 0));
    if (sort === "favorites") list.sort((a, b) => b.favorites - a.favorites);
    return list;
  }, [res, sort]);

  function go(next: { q?: string; sort?: ViewSort }) {
    const p = new URLSearchParams();
    const nq = next.q ?? q;
    if (nq) p.set("q", nq);
    const ns = next.sort ?? sort;
    if (ns !== "relevance") p.set("sort", ns);
    router.push(`${pathname}${p.size ? `?${p}` : ""}`);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (text.trim()) go({ q: text.trim() });
  }

  async function loadMore() {
    if (!res?.nextOffset) return;
    setMore(true);
    try {
      const next = await api<ListLookup>("/list-ideas/lookup", { body: { q, offset: res.nextOffset, ...(serverSort(sort) ? { sort: serverSort(sort) } : {}) } });
      setData({ key, res: { ...next, items: [...res.items, ...next.items.filter((i) => !res.items.some((x) => x.listingId === i.listingId))] } });
    } catch (e) {
      setError({ key, message: errText(e, "Không tải thêm được") });
    } finally {
      setMore(false);
    }
  }

  const heading = !res
    ? null
    : res.kind === "search"
      ? `Kết quả cho “${res.query}”: ${res.total.toLocaleString("vi-VN")} sản phẩm`
      : res.kind === "shop"
        ? `${res.total.toLocaleString("vi-VN")} sản phẩm đang bán của ${res.query}`
        : "Sản phẩm";

  return (
    <>
      <form className="row li-search" onSubmit={submit} role="search">
        <SourceSelect value="market" />
        <label htmlFor="li-q" className="sr-only">Từ khoá, link sản phẩm hoặc link shop</label>
        <input
          id="li-q"
          type="search"
          className="input"
          placeholder="Ví dụ: funny calendar 2027 · link sản phẩm · link shop · link trang tìm kiếm"
          value={text}
          onChange={(e) => setText(e.target.value)}
          style={{ flex: "1 1 320px" }}
        />
        <label htmlFor="li-sort" className="sr-only">Sắp xếp</label>
        <select id="li-sort" className="input" style={{ width: "auto" }} value={sort} onChange={(e) => go({ sort: e.target.value as ViewSort })}>
          {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
        <button type="submit" className="btn btn-primary" disabled={!text.trim()}>Tìm</button>
      </form>

      {!q && (
        <div className="card empty">
          <div className="title">Bắt đầu bằng một từ khoá hoặc một link</div>
          <p className="muted">Gõ từ khoá (ví dụ “embroidered sweatshirt”), hoặc dán link một sản phẩm, một shop, hay link trang tìm kiếm. Kết quả chỉ để xem; muốn lưu thì bấm “Xác nhận cào”.</p>
        </div>
      )}
      {err && <div role="alert" className="alert alert-danger">{err}</div>}
      {loading && <p className="muted" role="status">Đang tra cứu…</p>}

      {res && (
        <>
          {res.shop && <ShopCard shop={res.shop} showAll={res.kind === "listing"} />}
          {res.total > 0 && <CrawlBar key={key} res={res} q={q} sort={sort} onDone={(c) => setData({ key, res: { ...res, saved: { id: c.id, count: c.count, crawledAt: c.crawledAt } } })} />}
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 className="small" style={{ fontWeight: 600 }}>{heading}</h2>
            {(sort === "trending" || sort === "favorites") && <span className="xs muted">Sắp lại {items.length} sản phẩm đã tải</span>}
          </div>
          {items.length === 0 ? (
            <div className="card empty"><div className="title">Không có sản phẩm nào</div></div>
          ) : (
            <ul className="idea-grid" aria-label="Sản phẩm">
              {items.map((p) => <IdeaCard key={p.listingId} p={p} />)}
            </ul>
          )}
          {res.nextOffset !== null && (
            <div className="row" style={{ justifyContent: "center" }}>
              <button type="button" className="btn" onClick={() => void loadMore()} disabled={more}>{more ? "Đang tải…" : "Tải thêm"}</button>
            </div>
          )}
          <p className="xs muted">Nguồn không công bố số đã bán của từng sản phẩm; “đang lên” tính bằng lượt yêu thích chia số ngày từ lúc đăng. Số đã bán ở thẻ shop là của cả shop.</p>
        </>
      )}
    </>
  );
}

/** Popup tra cứu (chọn sàn, tìm, xem trước, xác nhận cào). Esc hoặc bấm nền để đóng. */
function LookupDialog({ open, onClose, children }: { open: boolean; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="modal li-lookup-modal"
      aria-labelledby="li-lookup-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      {open && (
        <>
          <div className="li-lookup-head">
            <h2 id="li-lookup-title">Tra cứu</h2>
            <button type="button" className="btn btn-sm" onClick={onClose}>Đóng</button>
          </div>
          <div className="li-lookup-body">{children}</div>
        </>
      )}
    </dialog>
  );
}

export function ListIdeasBrowser() {
  const router = useRouter();
  const params = useSearchParams();
  // Popup tra cứu mở khi có tab=lookup, hoặc có ô tra cứu (q/src) mà không phải đang xem một lần cào.
  const lookup = params.get("tab") === "lookup" || ((params.get("q") || params.get("src")) && params.get("tab") !== "saved");
  const src = params.get("src");
  const close = () => router.push(`/list-ideas${src && src !== "market" ? `?source=${src}` : ""}`);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>List Ideas</h1>
          <p className="sub">Sản phẩm tham khảo đã cào, theo từng sàn. Bấm Tra cứu để tìm và cào thêm.</p>
        </div>
        <Link href={`/list-ideas?tab=lookup${params.get("source") && params.get("source") !== "market" ? `&src=${params.get("source")}` : ""}`} className="btn btn-primary">
          Tra cứu
        </Link>
      </div>
      <SavedCrawls />
      <LookupDialog open={!!lookup} onClose={close}>
        <Lookup />
      </LookupDialog>
    </>
  );
}
