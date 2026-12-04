"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { usePreview } from "@/components/image-preview";
import { api, ApiError } from "@/lib/api";
import { ageText, money, type ListIdeaDetail } from "@/lib/list-ideas";
import { ShopCard } from "../list-ideas-browser";

export function Gallery({ images, title }: { images: string[]; title: string }) {
  const [i, setI] = useState(0);
  const preview = usePreview();
  if (!images.length) return <div className="idea-gallery-main empty">Không có ảnh</div>;
  const go = (d: number) => setI((x) => (x + d + images.length) % images.length);
  return (
    <div className="idea-gallery" onKeyDown={(e) => (e.key === "ArrowRight" ? go(1) : e.key === "ArrowLeft" ? go(-1) : undefined)}>
      <div className="idea-gallery-main">
        {/* eslint-disable-next-line @next/next/no-img-element -- ảnh CDN nguồn */}
        <img src={images[i]} alt={`${title}, ảnh ${i + 1}`} referrerPolicy="no-referrer" className="zoomable" title="Xem ảnh" onClick={() => preview.open(images.map((src, n) => ({ src, alt: `${title}, ảnh ${n + 1}`, caption: title })), i)} />
        {images.length > 1 && (
          <>
            <button type="button" className="gal-nav prev" aria-label="Ảnh trước" onClick={() => go(-1)}>‹</button>
            <button type="button" className="gal-nav next" aria-label="Ảnh sau" onClick={() => go(1)}>›</button>
            <span className="gal-count">{i + 1}/{images.length}</span>
          </>
        )}
      </div>
      {images.length > 1 && (
        <div className="idea-thumbs" role="list" aria-label="Ảnh sản phẩm">
          {images.map((src, n) => (
            <button key={src} type="button" role="listitem" aria-label={`Ảnh ${n + 1}`} aria-current={n === i} className={n === i ? "on" : undefined} onClick={() => setI(n)}>
              {/* eslint-disable-next-line @next/next/no-img-element -- ảnh CDN nguồn */}
              <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" />
            </button>
          ))}
        </div>
      )}
      {preview.node}
    </div>
  );
}

export function ListIdeaDetailView() {
  const { id } = useParams<{ id: string }>();
  const [d, setD] = useState<ListIdeaDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<{ product: ListIdeaDetail }>(`/list-ideas/products/${encodeURIComponent(id)}`)
      .then((r) => alive && setD(r.product))
      .catch((err) => alive && setError(err instanceof ApiError ? err.message : "Không tải được sản phẩm"));
    return () => {
      alive = false;
    };
  }, [id]);

  if (error) return <div role="alert" className="alert alert-danger">{error}</div>;
  if (!d) return <p className="muted" role="status">Đang tải…</p>;

  return (
    <>
      <div className="page-head">
        <div style={{ minWidth: 0 }}>
          <Link href="/list-ideas" className="small">← List Ideas</Link>
          <h1 className="idea-h1">{d.title}</h1>
          <p className="sub">{d.shopName ?? "—"} · mã {d.listingId}</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {d.url && <a className="btn" href={d.url} target="_blank" rel="noreferrer noopener">Mở trang gốc ↗</a>}
          <Link className="btn btn-primary" href={`/publish?idea=0:${d.listingId}`}>Đăng lên Shopify</Link>
        </div>
      </div>

      <div className="idea-top">
        <Gallery images={d.images} title={d.title} />
        <div className="stack" style={{ gap: 16, minWidth: 0 }}>
          <section className="card" style={{ gap: 12 }}>
            <div className="idea-bigprice">{money(d.price, d.currency)}{d.hasVariations ? <span className="small muted"> từ</span> : null}</div>
            <dl className="li-kpis">
              <div><dt>Yêu thích</dt><dd>{d.favorites.toLocaleString("vi-VN")}</dd></div>
              <div><dt>Đang lên</dt><dd>{d.favPerDay !== null ? `${d.favPerDay} ♥/ngày` : "—"}</dd></div>
              <div><dt>Đánh giá 30 ngày</dt><dd>{d.reviews30d ?? "—"}</dd></div>
              <div><dt>Tổng đánh giá</dt><dd>{d.reviewCount ?? "—"}</dd></div>
              <div><dt>Đã đăng</dt><dd>{ageText(d.ageDays)}{d.listedAt ? ` (${new Date(d.listedAt).toLocaleDateString("vi-VN")})` : ""}</dd></div>
              <div><dt>Biến thể</dt><dd>{d.hasVariations ? "Có" : "Không"}{d.personalizable ? " · cá nhân hoá" : ""}</dd></div>
            </dl>
            <p className="xs muted">Nguồn không công bố số đã bán của từng sản phẩm. Đánh giá 30 ngày là dấu hiệu bán gần đây tốt nhất (không phải đơn nào cũng có đánh giá).</p>
          </section>
          {d.tags.length > 0 && (
            <section className="card" style={{ gap: 10 }} aria-label="Tag">
              <h2 className="small" style={{ fontWeight: 600 }}>Tag ({d.tags.length})</h2>
              <div className="row" style={{ gap: 6 }}>
                {d.tags.map((t) => (
                  <Link key={t} className="chip chip-neutral" href={`/list-ideas?q=${encodeURIComponent(t)}`} title={`Tìm “${t}”`}>{t}</Link>
                ))}
              </div>
            </section>
          )}
          {d.shop && <ShopCard shop={d.shop} showAll />}
        </div>
      </div>

      {d.description && (
        <section className="card" aria-label="Mô tả">
          <h2>Mô tả</h2>
          <div className="li-desc">{d.description}</div>
        </section>
      )}
    </>
  );
}
