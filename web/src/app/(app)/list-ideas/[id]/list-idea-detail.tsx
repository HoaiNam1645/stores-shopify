"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { usePreview } from "@/components/image-preview";
import { api, ApiError } from "@/lib/api";
import { ageText, money, type ListIdeaDetail, type ListIdeaReview } from "@/lib/list-ideas";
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

const STEP = 30;

/** Đánh giá của sản phẩm: lọc có ảnh / có nội dung, ảnh bấm để xem phóng to. */
function Reviews({ reviews, total, savedAt }: { reviews: ListIdeaReview[]; total: number | null; savedAt: string | null }) {
  const [filter, setFilter] = useState<"all" | "image" | "text">("all");
  const [shown, setShown] = useState(STEP);
  const preview = usePreview();
  const photos = reviews.filter((r) => r.image);
  const withText = reviews.filter((r) => r.text).length;
  const list = filter === "image" ? photos : filter === "text" ? reviews.filter((r) => r.text) : reviews;
  const photoList = photos.map((r, k) => ({ src: r.image!, alt: `Ảnh đánh giá ${k + 1}`, caption: `${r.rating != null ? `${"★".repeat(r.rating)} · ` : ""}${r.text ?? ""}`.slice(0, 160) }));
  const openPhoto = (r: ListIdeaReview) => preview.open(photoList, photos.indexOf(r));
  const pick = (f: typeof filter) => {
    setFilter(f);
    setShown(STEP);
  };
  return (
    <section className="card" aria-label="Đánh giá" style={{ gap: 12 }}>
      <div className="row" style={{ gap: 10, flexWrap: "wrap", justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>Đánh giá ({(total ?? reviews.length).toLocaleString("vi-VN")})</h2>
        <span className="xs muted">
          {savedAt
            ? `Đã lưu ${reviews.length.toLocaleString("vi-VN")} đánh giá lúc ${new Date(savedAt).toLocaleString("vi-VN")}`
            : `Đang xem ${reviews.length.toLocaleString("vi-VN")} đánh giá mới nhất · xác nhận cào sản phẩm để lưu toàn bộ`}
        </span>
      </div>
      {reviews.length === 0 ? (
        <p className="small muted">Chưa có đánh giá.</p>
      ) : (
        <>
          <div className="seg" role="group" aria-label="Lọc đánh giá">
            <button type="button" aria-pressed={filter === "all"} className={filter === "all" ? "seg-on" : undefined} onClick={() => pick("all")}>Tất cả ({reviews.length.toLocaleString("vi-VN")})</button>
            <button type="button" aria-pressed={filter === "image"} className={filter === "image" ? "seg-on" : undefined} onClick={() => pick("image")}>Có ảnh ({photos.length.toLocaleString("vi-VN")})</button>
            <button type="button" aria-pressed={filter === "text"} className={filter === "text" ? "seg-on" : undefined} onClick={() => pick("text")}>Có nội dung ({withText.toLocaleString("vi-VN")})</button>
          </div>
          {filter !== "image" && photos.length > 0 && (
            <ul className="rv-photos" aria-label="Ảnh đánh giá">
              {photos.slice(0, 12).map((r, k) => (
                <li key={k}>
                  <button type="button" className="img-btn" aria-label={`Xem ảnh đánh giá ${k + 1}`} onClick={() => openPhoto(r)}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- ảnh CDN nguồn */}
                    <img src={r.image!} alt="" loading="lazy" referrerPolicy="no-referrer" />
                  </button>
                </li>
              ))}
              {photos.length > 12 && (
                <li>
                  <button type="button" className="rv-more" onClick={() => pick("image")}>+{photos.length - 12}</button>
                </li>
              )}
            </ul>
          )}
          <ol className="rv-list">
            {list.slice(0, shown).map((r, k) => (
              <li key={k} className="rv-item">
                <div className="row xs muted" style={{ gap: 8 }}>
                  {r.rating != null && <span className="rv-stars" aria-label={`${r.rating} sao`}>{"★".repeat(r.rating)}<span>{"★".repeat(Math.max(0, 5 - r.rating))}</span></span>}
                  {r.postedAt && <span>{new Date(r.postedAt).toLocaleDateString("vi-VN")}</span>}
                </div>
                <div className="rv-body">
                  {r.text ? <p className="small">{r.text}</p> : <p className="small muted">(Không có nội dung)</p>}
                  {r.image && (
                    <button type="button" className="img-btn rv-img" aria-label="Xem ảnh đánh giá" onClick={() => openPhoto(r)}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- ảnh CDN nguồn */}
                      <img src={r.image} alt="" loading="lazy" referrerPolicy="no-referrer" />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ol>
          {list.length > shown && (
            <div className="row" style={{ justifyContent: "center" }}>
              <button type="button" className="btn btn-sm" onClick={() => setShown((x) => x + STEP)}>Xem thêm ({(list.length - shown).toLocaleString("vi-VN")})</button>
            </div>
          )}
        </>
      )}
      {preview.node}
    </section>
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

      {d.reviews && <Reviews reviews={d.reviews} total={d.reviewCount} savedAt={d.reviewsSavedAt ?? null} />}

      {d.description && (
        <section className="card" aria-label="Mô tả">
          <h2>Mô tả</h2>
          <div className="li-desc">{d.description}</div>
        </section>
      )}
    </>
  );
}
