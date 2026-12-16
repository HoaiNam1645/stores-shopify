"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api";
import type { CrawlSummary, ListIdeaItem, ListIdeaShop } from "@/lib/list-ideas";
import { collectionInfo, parseStoreInput, product, productsPage, storeInfo, StoreError, toIdeaItem, toImportItem, type StoreInfo, type StoreInput } from "@/lib/shopify-store";
import { IdeaCard, ShopCard, SourceSelect } from "./list-ideas-browser";
import { BRAND } from "@/lib/brand";

const PAGE = 48;
const LIMITS = [48, 100, 200, 500];
type StoreSort = "newest" | "price_asc" | "price_desc";
const SORTS: { value: StoreSort; label: string }[] = [
  { value: "newest", label: "Mới đăng" },
  { value: "price_asc", label: "Giá thấp đến cao" },
  { value: "price_desc", label: "Giá cao đến thấp" },
];
const errText = (err: unknown, fallback: string) => (err instanceof StoreError || err instanceof ApiError ? err.message : fallback);

interface Loaded {
  key: string;
  input: StoreInput;
  store: StoreInfo;
  collectionTitle: string | null;
  total: number;
  items: ListIdeaItem[];
  page: number;
  done: boolean;
  saved: { id: string; count: number; crawledAt: string } | null;
}

function shopOf(s: StoreInfo): ListIdeaShop {
  return { shopId: `shp-${s.domain}`, source: "shopify", name: s.name, title: null, url: `https://${s.domain}`, iconUrl: null, currency: s.currency, soldCount: 0, reviewCount: 0, reviewAverage: null, activeCount: s.productCount, openedAt: null, ageDays: null };
}

function savedQuery(input: StoreInput) {
  const p = new URLSearchParams({ kind: input.kind, domain: input.domain });
  if (input.kind === "collection") p.set("collection", input.collection);
  if (input.kind === "listing") p.set("handle", input.handle);
  return `/list-ideas/imports/saved?${p}`;
}

/** Trình duyệt đọc store (IP người dùng), xác nhận thì gửi về Macor lưu theo đợt. */
function StoreCrawlBar({ data, onDone }: { data: Loaded; onDone: (c: CrawlSummary) => void }) {
  const single = data.input.kind === "listing";
  const cap = Math.max(1, Math.min(data.total || data.items.length, 500));
  const options = [...new Set([...LIMITS.filter((n) => n < cap), cap])];
  const [limit, setLimit] = useState(Math.min(100, cap));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<CrawlSummary | null>(null);
  const n = single ? 1 : limit;

  async function crawl() {
    setError(null);
    try {
      const input = data.input;
      let raws: Awaited<ReturnType<typeof productsPage>> = [];
      if (input.kind === "listing") {
        setBusy("Đang đọc sản phẩm…");
        raws = [await product(input.domain, input.handle)];
      } else {
        for (let page = 1; raws.length < n; page++) {
          setBusy(`Đang đọc từ store: ${raws.length}/${n} sản phẩm…`);
          const rows = await productsPage(input, page, 250);
          raws.push(...rows);
          if (rows.length < 250) break;
        }
        raws = raws.slice(0, n);
      }
      if (!raws.length) throw new StoreError("Store không có sản phẩm nào để lưu.");
      const items = raws.map(toImportItem);
      let crawl: CrawlSummary | null = null;
      for (let i = 0; i < items.length; i += 100) {
        setBusy(`Đang lưu vào ${BRAND}: ${Math.min(i + 100, items.length)}/${items.length}…`);
        const r = await api<{ crawl: CrawlSummary }>("/list-ideas/imports", {
          body: {
            kind: input.kind,
            domain: input.domain,
            ...(input.kind === "collection" ? { collection: input.collection, collectionTitle: data.collectionTitle ?? input.collection } : {}),
            shop: { name: data.store.name, currency: data.store.currency, productCount: data.store.productCount },
            total: data.total,
            items: items.slice(i, i + 100),
            append: i > 0,
          },
        });
        crawl = r.crawl;
      }
      setDone(crawl);
      onDone(crawl!);
    } catch (err) {
      setError(errText(err, "Không cào được"));
    } finally {
      setBusy(null);
    }
  }

  if (done) {
    return (
      <div role="status" className="alert alert-success li-crawlbar">
        <span>Đã cào và lưu <strong>{done.count}</strong> sản phẩm.</span>
        <Link className="btn btn-sm" href={`/list-ideas?tab=saved&crawl=${done.id}`}>Xem trong Đã cào</Link>
      </div>
    );
  }
  return (
    <section className="card li-crawlbar" aria-label="Cào dữ liệu">
      <div className="small">
        <strong>Đang xem, chưa lưu.</strong>{" "}
        {data.saved ? (
          <>
            Đã cào {data.saved.count} sản phẩm lúc {new Date(data.saved.crawledAt).toLocaleString("vi-VN")} ·{" "}
            <Link href={`/list-ideas?tab=saved&crawl=${data.saved.id}`}>Xem bản đã cào</Link>. Cào lại sẽ cập nhật bản đó.
          </>
        ) : (
          `Dữ liệu đọc thẳng từ store qua trình duyệt của bạn; xác nhận cào thì lưu vào ${BRAND} (kèm option, biến thể, giá từng biến thể).`
        )}
      </div>
      <div className="row" style={{ gap: 10 }}>
        {!single && (
          <>
            <label htmlFor="st-limit" className="small muted">Số sản phẩm</label>
            <select id="st-limit" className="input input-sm" style={{ width: "auto" }} value={limit} disabled={!!busy} onChange={(e) => setLimit(Number(e.target.value))}>
              {options.map((x) => <option key={x} value={x}>{x === data.total ? `Tất cả (${x})` : x}</option>)}
            </select>
          </>
        )}
        <button type="button" className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => void crawl()}>
          {busy ?? (single ? "Xác nhận cào sản phẩm này" : `Xác nhận cào ${n} sản phẩm`)}
        </button>
      </div>
      {!busy && !single && n > 250 && <span className="xs muted">Đọc từng trang 250 sản phẩm, cách nhau một chút để store không chặn.</span>}
      {error && <span role="alert" className="small text-danger">{error}</span>}
    </section>
  );
}

export function StoreLookup() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const q = params.get("q") ?? "";
  const [sort, setSort] = useState<StoreSort>("newest");
  const [text, setText] = useState(q);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [more, setMore] = useState(false);
  const input = useMemo(() => parseStoreInput(q), [q]);
  const key = q;

  useEffect(() => {
    if (!q || !input) return;
    let alive = true;
    (async () => {
      const store = await storeInfo(input.domain);
      let collectionTitle: string | null = null;
      let total = store.productCount;
      let items: ListIdeaItem[];
      let done = true;
      if (input.kind === "listing") {
        items = [toIdeaItem(await product(input.domain, input.handle), store)];
        total = 1;
      } else {
        if (input.kind === "collection") {
          const c = await collectionInfo(input.domain, input.collection);
          collectionTitle = c.title;
          total = c.count;
        }
        const rows = await productsPage(input, 1, PAGE);
        items = rows.map((r) => toIdeaItem(r, store));
        done = rows.length < PAGE;
      }
      const saved = (await api<{ saved: Loaded["saved"] }>(savedQuery(input)).catch(() => ({ saved: null }))).saved;
      if (alive) setData({ key, input, store, collectionTitle, total, items, page: 1, done, saved });
    })().catch((err) => alive && setError({ key, message: errText(err, "Không đọc được store") }));
    return () => {
      alive = false;
    };
  }, [q, input, key]);

  const res = data?.key === key ? data : null;
  const err = !q ? null : !input ? "Không nhận ra link. Dán link store (ví dụ https://tenstore.com), link collection hoặc link sản phẩm Shopify." : error?.key === key ? error.message : null;
  const loading = !!q && !!input && !res && !err;

  const items = useMemo(() => {
    const list = [...(res?.items ?? [])];
    if (sort === "price_asc") list.sort((a, b) => a.price - b.price);
    if (sort === "price_desc") list.sort((a, b) => b.price - a.price);
    return list;
  }, [res, sort]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (text.trim()) router.push(`${pathname}?tab=lookup&src=shopify&q=${encodeURIComponent(text.trim())}`);
  }

  async function loadMore() {
    if (!res || res.done || res.input.kind === "listing") return;
    setMore(true);
    try {
      const rows = await productsPage(res.input, res.page + 1, PAGE);
      const add = rows.map((r) => toIdeaItem(r, res.store)).filter((i) => !res.items.some((x) => x.listingId === i.listingId));
      setData({ ...res, items: [...res.items, ...add], page: res.page + 1, done: rows.length < PAGE });
    } catch (e) {
      setError({ key, message: errText(e, "Không tải thêm được") });
    } finally {
      setMore(false);
    }
  }

  const heading = !res
    ? null
    : res.input.kind === "listing"
      ? "Sản phẩm"
      : `${res.total ? res.total.toLocaleString("vi-VN") : "Nhiều"} sản phẩm${res.collectionTitle ? ` trong “${res.collectionTitle}”` : ""} của ${res.store.name} · đã tải ${res.items.length}`;

  return (
    <>
      <form className="row li-search" onSubmit={submit} role="search">
        <SourceSelect value="shopify" />
        <label htmlFor="li-q" className="sr-only">Link store, collection hoặc sản phẩm Shopify</label>
        <input id="li-q" type="search" className="input" placeholder="Link store, collection hoặc sản phẩm Shopify (ví dụ https://tenstore.com)" value={text} onChange={(e) => setText(e.target.value)} style={{ flex: "1 1 320px" }} />
        <label htmlFor="li-sort" className="sr-only">Sắp xếp</label>
        <select id="li-sort" className="input" style={{ width: "auto" }} value={sort} onChange={(e) => setSort(e.target.value as StoreSort)}>
          {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
        <button type="submit" className="btn btn-primary" disabled={!text.trim()}>Tìm</button>
      </form>

      {!q && (
        <div className="card empty">
          <div className="title">Dán link một store Shopify</div>
          <p className="muted">Link store, link một collection, hoặc link một sản phẩm. Dữ liệu đọc thẳng từ store qua trình duyệt của bạn; muốn lưu thì bấm “Xác nhận cào”.</p>
        </div>
      )}
      {err && <div role="alert" className="alert alert-danger">{err}</div>}
      {loading && <p className="muted" role="status">Đang đọc store…</p>}

      {res && (
        <>
          <ShopCard shop={shopOf(res.store)} showAll={res.input.kind !== "shop"} />
          <StoreCrawlBar key={key} data={res} onDone={(c) => setData({ ...res, saved: { id: c.id, count: c.count, crawledAt: c.crawledAt } })} />
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 className="small" style={{ fontWeight: 600 }}>{heading}</h2>
            {sort !== "newest" && <span className="xs muted">Sắp lại {items.length} sản phẩm đã tải</span>}
          </div>
          {items.length === 0 ? (
            <div className="card empty"><div className="title">Không có sản phẩm nào</div></div>
          ) : (
            <ul className="idea-grid" aria-label="Sản phẩm">
              {items.map((p) => <IdeaCard key={p.listingId} p={p} />)}
            </ul>
          )}
          {!res.done && res.input.kind !== "listing" && (
            <div className="row" style={{ justifyContent: "center" }}>
              <button type="button" className="btn" onClick={() => void loadMore()} disabled={more}>{more ? "Đang tải…" : "Tải thêm"}</button>
            </div>
          )}
          <p className="xs muted">Shopify không công bố số đã bán; thứ tự mặc định là sản phẩm mới đăng trước.</p>
        </>
      )}
    </>
  );
}
