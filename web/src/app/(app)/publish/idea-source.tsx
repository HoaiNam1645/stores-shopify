"use client";

import Link from "next/link";
import type { IdeaMatch, IdeaPrepare } from "@/lib/ideas";
import { TARGET_LABEL } from "@/lib/listing-types";

function priceText(min: number | null, max: number | null, currency: string) {
  if (min === null) return "—";
  const f = (n: number) => `${n.toFixed(2)} ${currency}`;
  return max !== null && max !== min ? `${f(min)} – ${f(max)}` : f(min);
}

/** Thẻ nguồn khi đăng từ Ideas: sản phẩm TikTok gốc, các lần đã đăng, cảnh báo khi tải ảnh. */
export function IdeaSource({ idea, prep, error }: { idea: { storeId: number; productId: string }; prep: IdeaPrepare | null; error: string | null }) {
  const list = idea.storeId === 0;
  const back = list ? `/list-ideas/${idea.productId}` : `/ideas/${idea.storeId}/${idea.productId}`;
  const from = list ? "Từ List Ideas" : "Từ Ideas TikTok";
  if (error) {
    return (
      <div role="alert" className="alert alert-danger">
        {error}. <Link href={back}>Về trang sản phẩm gốc</Link>
      </div>
    );
  }
  if (!prep) {
    return (
      <section className="card idea-src" aria-label="Sản phẩm gốc" aria-busy="true">
        <div className="idea-src-thumb skeleton" />
        <div className="idea-src-body">
          <span className="xs muted">{from}</span>
          <span className="muted">Đang lấy tên, mô tả và tải ảnh từ sản phẩm gốc…</span>
        </div>
      </section>
    );
  }
  const i = prep.idea;
  return (
    <>
      <section className="card idea-src" aria-label="Sản phẩm gốc">
        {i.image ? <img className="idea-src-thumb" src={i.image} alt="" referrerPolicy="no-referrer" /> : <div className="idea-src-thumb" />}
        <div className="idea-src-body">
          <span className="xs muted">{from} · {i.storeName}</span>
          <Link href={back} className="idea-src-title" title={i.title}>{i.title}</Link>
          <span className="small muted">
            {list ? null : <>Bán 30 ngày <strong>{i.sold30d.toLocaleString("vi-VN")}</strong> · </>}
            Giá {list ? "gốc" : "TikTok"} {priceText(i.priceMin, i.priceMax, i.currency)} · {i.skuCount} SKU
            {i.category ? ` · ${i.category}` : ""}
          </span>
        </div>
        {prep.published.length > 0 && (
          <div className="idea-src-done">
            <span className="chip chip-warning">Đã đăng {prep.published.length} lần</span>
            <ul className="xs">
              {prep.published.slice(0, 3).map((l, n) => (
                <li key={l.id ?? n}>
                  {l.id ? <Link href={`/publish/${l.id}`}>{l.title}</Link> : <span>{l.title}</span>}
                  <span className="muted"> · {l.targets.map((t) => `${t.storeName} (${TARGET_LABEL[t.status].toLowerCase()})`).join(", ")} · {new Date(l.createdAt).toLocaleDateString("vi-VN")}{l.createdBy ? ` · ${l.createdBy}` : ""}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      {prep.warnings.length > 0 && (
        <div role="note" className="alert alert-warning" style={{ flexDirection: "column", alignItems: "flex-start", gap: 2 }}>
          {prep.warnings.map((w, n) => <span key={n}>{w}</span>)}
        </div>
      )}
    </>
  );
}

/** Kết quả khớp option TikTok với template, ngay trên bảng option. */
export function MatchReport({ match, error }: { match: IdeaMatch | null; error: string | null }) {
  if (error) return <p role="alert" className="small" style={{ color: "var(--danger)" }}>{error}</p>;
  if (!match) return <p className="muted small" role="status">Đang khớp option với sản phẩm TikTok…</p>;
  const matched = match.options.filter((o) => o.status === "matched");
  const kept = match.options.filter((o) => o.status === "unmatched");
  return (
    <div role="note" className="alert alert-info match-report">
      <span>
        Khớp với TikTok: còn <strong>{match.variantCount}</strong>/{match.templateVariantCount} biến thể của template.
        {matched.length > 0 && <> {matched.map((o) => `${o.name}: ${o.matched.join(", ")}`).join(" · ")}.</>}
      </span>
      {kept.length > 0 && <span className="xs">Giữ nguyên (TikTok không có option này): {kept.map((o) => o.name).join(", ")}.</span>}
      {match.tiktokUnmatched.length > 0 && (
        <span className="xs">Template không có: {match.tiktokUnmatched.map((o) => `${o.name} ${o.values.slice(0, 8).join(", ")}${o.values.length > 8 ? ` và ${o.values.length - 8} giá trị khác` : ""}`).join(" · ")}.</span>
      )}
      {match.warnings.map((w, n) => <span key={n} className="xs">{w}.</span>)}
      {match.pricing.source === "TIKTOK" && (
        <span className="xs">
          Giá: lấy từ sản phẩm gốc cho <strong>{match.pricing.priced}</strong> biến thể
          {match.pricing.min !== null && ` (${match.pricing.min === match.pricing.max ? `$${match.pricing.min.toFixed(2)}` : `$${match.pricing.min.toFixed(2)} – $${match.pricing.max!.toFixed(2)}`})`}
          {match.pricing.unpriced.length > 0 && `; ${match.pricing.unpriced.length} biến thể không có giá gốc dùng giá template`}
          {match.pricing.merged > 0 && `; ${match.pricing.merged} biến thể gộp nhiều giá gốc (ví dụ có/không in tên) lấy giá thấp nhất`}.
        </span>
      )}
      <span className="xs muted">Bấm giá trị bên dưới để bật lại giá trị bị bỏ.</span>
    </div>
  );
}
