"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { DataTable, type Column } from "@/components/data-table";
import { api, ApiError } from "@/lib/api";
import { ITEM_STATE, type BatchItem, type BatchView } from "@/lib/batches";
import { TARGET_LABEL } from "@/lib/listing-types";

const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

export function ProgressBar({ counts }: { counts: BatchView["counts"] }) {
  const pct = (n: number) => `${counts.total ? (n / counts.total) * 100 : 0}%`;
  return (
    <div
      className="batch-progress"
      role="progressbar"
      aria-label="Tiến độ lô đăng"
      aria-valuemin={0}
      aria-valuemax={counts.total}
      aria-valuenow={counts.done + counts.failed}
      aria-valuetext={`${counts.done} xong, ${counts.failed} lỗi, ${counts.running} đang chạy`}
    >
      <span className="done" style={{ width: pct(counts.done) }} />
      <span className="failed" style={{ width: pct(counts.failed) }} />
      <span className="running" style={{ width: pct(counts.running) }} />
    </div>
  );
}

/** Tiến độ một lô đăng: tự cập nhật mỗi 3 giây tới khi xong; thử lại các sản phẩm lỗi. */
export function BatchProgress() {
  const { id } = useParams<{ id: string }>();
  const [b, setB] = useState<BatchView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    api<{ batch: BatchView }>(`/listing-batches/${id}`)
      .then((r) => alive && (setB(r.batch), setError(null)))
      .catch((err) => alive && setError(errText(err, "Không tải được lô đăng")));
    return () => {
      alive = false;
    };
  }, [id, tick]);

  const finished = b?.counts.finished ?? false;
  useEffect(() => {
    if (!b || finished) return;
    const t = setTimeout(() => setTick((x) => x + 1), 3000);
    return () => clearTimeout(t);
  }, [b, finished]);

  async function retry() {
    setRetrying(true);
    try {
      const r = await api<{ batch: BatchView }>(`/listing-batches/${id}/retry`, { method: "POST" });
      setB(r.batch);
      setError(null);
    } catch (err) {
      setError(errText(err, "Không thử lại được"));
    } finally {
      setRetrying(false);
    }
  }

  if (error && !b) return <div className="stack"><Link href="/publish/batches" className="small">← Các lô đăng</Link><div role="alert" className="alert alert-danger">{error}</div></div>;
  if (!b) return <p className="muted">Đang tải…</p>;
  const c = b.counts;

  const columns: Column<BatchItem>[] = [
    {
      key: "product",
      header: "Sản phẩm",
      render: (i) => (
        <div className="row" style={{ gap: 10, flexWrap: "nowrap", minWidth: 0 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- ảnh CDN TikTok */}
          {i.image ? <img className="bulk-thumb" src={i.image} alt="" referrerPolicy="no-referrer" /> : <span className="bulk-thumb" />}
          <div className="stack" style={{ gap: 2, minWidth: 0 }}>
            {i.listingId ? <Link href={`/publish/${i.listingId}`} title={i.title}>{i.title}</Link> : <span title={i.title}>{i.title}</span>}
            <span className="xs muted">
              <Link href={`/ideas/${i.ideaStoreId}/${i.ideaProductId}`} target="_blank" rel="noopener">TikTok</Link>
              {i.template ? <span title={i.template.name}> · {i.template.code}</span> : ""}
              {i.variantCount !== null ? ` · ${i.variantCount} biến thể` : ""}
            </span>
          </div>
        </div>
      ),
    },
    { key: "state", header: "Trạng thái", width: 150, render: (i) => <span className={`chip ${ITEM_STATE[i.state].chip}`}>{ITEM_STATE[i.state].label}</span> },
    {
      key: "stores",
      header: "Store",
      width: 300,
      render: (i) => {
        const msg = i.error ?? i.targets.find((t) => t.error)?.error ?? null;
        return (
          <div className="stack" style={{ gap: 2, minWidth: 0 }}>
            <span className="small">
              {i.targets.length
                ? i.targets.map((t, n) => (
                    <span key={t.id}>
                      {n > 0 && ", "}
                      {t.adminUrl ? <a href={t.adminUrl} target="_blank" rel="noopener noreferrer">{t.storeName}</a> : t.storeName} ({TARGET_LABEL[t.status].toLowerCase()})
                    </span>
                  ))
                : "—"}
            </span>
            {msg && <span className={`xs ${i.state === "failed" || i.state === "publish_failed" ? "text-danger" : "muted"}`} title={msg}>{msg}</span>}
          </div>
        );
      },
    },
  ];

  return (
    <>
      <div className="stack" style={{ gap: 8 }}>
        <Link href="/publish/batches" className="small">← Các lô đăng</Link>
        <div className="page-head">
          <div style={{ minWidth: 0 }}>
            <h1>Lô đăng {c.total} sản phẩm</h1>
            <p className="sub">
              {b.templateName} · {b.stores.join(", ")} · {b.status === "DRAFT" ? "Draft" : "Active"} · mô tả {b.descriptionSource === "TIKTOK" ? "TikTok" : "template"} · giá {b.priceSource === "TIKTOK" ? `TikTok${b.priceRule && (b.priceRule.mode !== "none" || b.priceRule.round99) ? " (có điều chỉnh)" : ""}` : "template"} · {new Date(b.createdAt).toLocaleString("vi-VN")}
              {b.createdBy ? ` · ${b.createdBy.name}` : ""}
            </p>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <Link href={`/history?batch=${b.id}`} className="btn">Xem trong Lịch sử</Link>
            {c.failed > 0 && (
              <button type="button" className="btn btn-primary" onClick={() => void retry()} disabled={retrying}>
                {retrying ? "Đang thử lại…" : `Thử lại ${c.failed} sản phẩm lỗi`}
              </button>
            )}
          </div>
        </div>
      </div>

      {error && <div role="alert" className="alert alert-danger">{error}</div>}

      <section className="card" aria-label="Tiến độ" style={{ gap: 10 }}>
        <div className="row" style={{ justifyContent: "space-between", gap: 12 }}>
          <span aria-live="polite">
            <strong>{c.done}/{c.total}</strong> xong · <span className={c.failed ? "text-danger" : undefined}>{c.failed} lỗi</span> · {c.running} đang chạy
          </span>
          <span className="small muted">{finished ? "Đã chạy xong" : "Tự cập nhật mỗi 3 giây · đóng trang không ảnh hưởng"}</span>
        </div>
        <ProgressBar counts={c} />
      </section>

      <DataTable label="Sản phẩm trong lô" columns={columns} rows={b.items} rowKey={(i) => i.id} />
    </>
  );
}
