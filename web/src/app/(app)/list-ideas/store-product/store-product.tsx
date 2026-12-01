"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ageText, money } from "@/lib/list-ideas";
import { parseStoreInput, product, storeInfo, StoreError, toImportItem, type StoreInfo } from "@/lib/shopify-store";
import { Gallery } from "../[id]/list-idea-detail";

type Item = ReturnType<typeof toImportItem>;

/** Mô tả của store hiển thị dạng chữ (không chèn HTML lạ vào Macor). */
function plain(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script, style, noscript, template, iframe").forEach((el) => el.remove());
  doc.querySelectorAll("br, p, li, div, h1, h2, h3, h4").forEach((el) => el.append("\n"));
  return (doc.body.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
}

/** Chi tiết sản phẩm Shopify: trình duyệt đọc thẳng từ store (chỉ xem). */
export function StoreProductView() {
  const u = useSearchParams().get("u") ?? "";
  const [data, setData] = useState<{ item: Item; store: StoreInfo; days: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = parseStoreInput(u);

  useEffect(() => {
    if (!input || input.kind !== "listing") return;
    let alive = true;
    Promise.all([product(input.domain, input.handle), storeInfo(input.domain)])
      .then(([p, store]) => {
        if (!alive) return;
        const item = toImportItem(p);
        const days = item.publishedAt ? Math.max(1, Math.floor((Date.now() - new Date(item.publishedAt).getTime()) / 86_400_000)) : null;
        setData({ item, store, days });
      })
      .catch((err) => alive && setError(err instanceof StoreError ? err.message : "Không đọc được sản phẩm"));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- theo link
  }, [u]);

  if (!input || input.kind !== "listing") return <div role="alert" className="alert alert-danger">Link sản phẩm không hợp lệ.</div>;
  if (error) return <div role="alert" className="alert alert-danger">{error}</div>;
  if (!data) return <p className="muted" role="status">Đang đọc sản phẩm từ store…</p>;

  const { item: p, store, days } = data;
  const prices = p.variants.map((v) => v.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const desc = p.bodyHtml ? plain(p.bodyHtml) : "";
  const optNames = p.options.map((o) => o.name);

  return (
    <>
      <div className="page-head">
        <div style={{ minWidth: 0 }}>
          <Link href={`/list-ideas?tab=lookup&src=shopify&q=${encodeURIComponent(`https://${store.domain}`)}`} className="small">← {store.name}</Link>
          <h1 className="idea-h1">{p.title}</h1>
          <p className="sub">{store.domain}{p.vendor ? ` · ${p.vendor}` : ""}{p.productType ? ` · ${p.productType}` : ""}</p>
        </div>
        <a className="btn" href={`https://${store.domain}/products/${p.handle}`} target="_blank" rel="noreferrer noopener">Mở trang gốc ↗</a>
      </div>

      <div className="idea-top">
        <Gallery images={p.images} title={p.title} />
        <div className="stack" style={{ gap: 16, minWidth: 0 }}>
          <section className="card" style={{ gap: 12 }}>
            <div className="idea-bigprice">{money(min, store.currency)}{max > min ? ` – ${money(max, store.currency)}` : ""}</div>
            <dl className="li-kpis">
              <div><dt>Biến thể</dt><dd>{p.variants.length}</dd></div>
              <div><dt>Option</dt><dd>{optNames.join(", ") || "—"}</dd></div>
              <div><dt>Đã đăng</dt><dd>{ageText(days)}{p.publishedAt ? ` (${new Date(p.publishedAt).toLocaleDateString("vi-VN")})` : ""}</dd></div>
              <div><dt>Ảnh</dt><dd>{p.images.length}</dd></div>
            </dl>
            <p className="xs muted">Shopify không công bố số đã bán của sản phẩm.</p>
          </section>
          {p.tags.length > 0 && (
            <section className="card" style={{ gap: 10 }} aria-label="Tag">
              <h2 className="small" style={{ fontWeight: 600 }}>Tag ({p.tags.length})</h2>
              <div className="row" style={{ gap: 6 }}>
                {p.tags.map((t) => <span key={t} className="chip chip-neutral">{t}</span>)}
              </div>
            </section>
          )}
        </div>
      </div>

      <section className="card flush" aria-label="Biến thể">
        <table className="data-table">
          <thead>
            <tr>
              {optNames.map((n) => <th key={n}>{n}</th>)}
              <th>SKU</th>
              <th>Giá</th>
              <th>Giá gạch</th>
              <th>Còn hàng</th>
            </tr>
          </thead>
          <tbody>
            {p.variants.slice(0, 300).map((v) => (
              <tr key={v.id}>
                {optNames.map((_, i) => <td key={i}>{[v.option1, v.option2, v.option3][i] ?? "—"}</td>)}
                <td className="mono small">{v.sku ?? "—"}</td>
                <td>{money(v.price, store.currency)}</td>
                <td>{v.compareAt && v.compareAt > v.price ? money(v.compareAt, store.currency) : "—"}</td>
                <td>{v.available ? "Có" : "Hết"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {desc && (
        <section className="card" aria-label="Mô tả">
          <h2>Mô tả</h2>
          <div className="li-desc">{desc}</div>
        </section>
      )}
    </>
  );
}
