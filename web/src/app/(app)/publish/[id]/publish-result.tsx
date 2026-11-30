"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { priceRange, TARGET_LABEL, type ListingTarget, type ListingView, type Step } from "@/lib/listing-types";

const STEP_ICON: Record<Step["state"], [string, string]> = {
  done: ["✓", "Xong"],
  running: ["…", "Đang chạy"],
  failed: ["✕", "Lỗi"],
  pending: ["", "Chưa chạy"],
  skipped: ["–", "Bỏ qua"],
};

const CHIP: Record<ListingTarget["status"], string> = {
  QUEUED: "chip-neutral",
  RUNNING: "chip-info",
  SUCCEEDED: "chip-success",
  FAILED: "chip-danger",
};

function duration(t: ListingTarget): string | null {
  if (!t.startedAt || !t.finishedAt) return null;
  const s = Math.max(1, Math.round((new Date(t.finishedAt).getTime() - new Date(t.startedAt).getTime()) / 1000));
  return s < 60 ? `${s} giây` : `${Math.floor(s / 60)} phút ${s % 60} giây`;
}

export function PublishResult() {
  const { id } = useParams<{ id: string }>();
  const [listing, setListing] = useState<ListingView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const running = listing?.targets.some((t) => t.status === "QUEUED" || t.status === "RUNNING") ?? true;

  useEffect(() => {
    let cancelled = false;
    api<{ listing: ListingView }>(`/listings/${id}`)
      .then((r) => !cancelled && (setListing(r.listing), setError(null)))
      .catch((err) => !cancelled && setError(err instanceof ApiError ? err.message : "Không tải được kết quả"));
    return () => {
      cancelled = true;
    };
  }, [id, tick]);

  // Còn store đang chạy thì làm mới mỗi 2 giây.
  useEffect(() => {
    if (!running) return;
    const t = setTimeout(() => setTick((n) => n + 1), 2000);
    return () => clearTimeout(t);
  }, [running, tick]);

  async function retry(t: ListingTarget) {
    setRetrying(t.id);
    try {
      const r = await api<{ listing: ListingView }>(`/listings/${id}/targets/${t.id}/retry`, { body: {} });
      setListing(r.listing);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thử lại được");
    } finally {
      setRetrying(null);
    }
  }

  if (error && !listing) return <div role="alert" className="alert alert-danger">{error}</div>;
  if (!listing) return <p className="muted">Đang tải…</p>;

  const failed = listing.targets.filter((t) => t.status === "FAILED").length;
  const started = new Date(listing.updatedAt);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{listing.title}</h1>
          <p className="sub">
            {listing.templateName} · mã {listing.productCode} · {listing.variantCount} biến thể · {priceRange(listing.priceMin, listing.priceMax)} · {listing.status === "ACTIVE" ? "Active" : "Draft"}
            {listing.createdBy ? ` · ${listing.createdBy.name}` : ""} · {started.toLocaleString("vi-VN")}
          </p>
        </div>
        <div className="row">
          <Link href={`/publish/${listing.id}/edit`} className={`btn${running ? " disabled" : ""}`} aria-disabled={running} onClick={(e) => running && e.preventDefault()}>Sửa sản phẩm</Link>
        </div>
      </div>

      {error && <div role="alert" className="alert alert-danger">{error}</div>}
      {running ? (
        <div role="status" className="alert alert-info">Đang chạy trong hàng đợi. Bạn có thể rời trang; kết quả lưu ở Lịch sử đăng.</div>
      ) : failed ? (
        <div role="status" className="alert alert-warning">{failed} store lỗi. Bấm “Thử lại bước lỗi”: sản phẩm đã tạo được cập nhật, không tạo bản trùng.</div>
      ) : (
        <div role="status" className="alert alert-success">Đã đăng xong lên {listing.targets.length} store.</div>
      )}

      <div className="result-grid">
        {listing.targets.map((t) => {
          const took = duration(t);
          return (
            <section key={t.id} className={`card result-card ${t.status.toLowerCase()}`} aria-labelledby={`t-${t.id}`}>
              <div className="card-head">
                <div>
                  <h2 id={`t-${t.id}`}>{t.storeName}</h2>
                  <span className="xs muted">{t.storeDomain}{t.attempts > 1 ? ` · lần chạy ${t.attempts}` : ""}{took ? ` · ${took}` : ""}</span>
                </div>
                <span className="row" style={{ gap: 6 }}>
                  {t.status === "SUCCEEDED" && t.shopStatus && (
                    <span
                      className={`chip ${t.shopStatus === "DELETED" ? "chip-danger" : t.shopStatus === "ACTIVE" ? "chip-success" : "chip-neutral"}`}
                      title={t.shopSyncedAt ? `Trạng thái trên Shopify, đồng bộ lúc ${new Date(t.shopSyncedAt).toLocaleString("vi-VN")}` : "Trạng thái trên Shopify"}
                    >
                      {t.shopStatus === "DELETED" ? "Đã xoá trên store" : `Trên store: ${t.shopStatus[0]}${t.shopStatus.slice(1).toLowerCase()}`}
                    </span>
                  )}
                  <span className={`chip ${CHIP[t.status]}`}>{t.status === "FAILED" ? `Lỗi ở bước ${t.steps.findIndex((s) => s.state === "failed") + 1}` : TARGET_LABEL[t.status]}</span>
                </span>
              </div>
              <ol className="step-list">
                {t.steps.map((s) => (
                  <li key={s.key} className={s.state}>
                    <span className="step-icon" role="img" aria-label={STEP_ICON[s.state][1]}>{STEP_ICON[s.state][0]}</span>
                    <span className="step-body">
                      <span className="step-label">{s.label}</span>
                      {s.note && <span className="xs step-note">{s.note}</span>}
                    </span>
                  </li>
                ))}
              </ol>
              <div className="row">
                {t.status === "SUCCEEDED" && (t.shopStatus ?? listing.status) === "ACTIVE" && t.storefrontUrl && (
                  <a href={t.storefrontUrl} target="_blank" rel="noreferrer" className="btn btn-primary btn-sm">Xem trên store</a>
                )}
                {t.adminUrl && <a href={t.adminUrl} target="_blank" rel="noreferrer" className="btn btn-sm">Mở trong Shopify admin</a>}
                {t.status === "FAILED" && t.storeId && (
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => void retry(t)} disabled={retrying === t.id}>
                    {retrying === t.id ? "Đang gửi…" : "Thử lại bước lỗi"}
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </div>

      <div className="row">
        <Link href="/publish" className="btn">Đăng sản phẩm khác</Link>
        <Link href="/history" className="btn">Xem lịch sử đăng</Link>
      </div>
    </>
  );
}
