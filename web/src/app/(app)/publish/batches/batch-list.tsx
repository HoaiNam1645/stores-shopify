"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { DataTable, type Column } from "@/components/data-table";
import { api, ApiError } from "@/lib/api";
import type { BatchSummary } from "@/lib/batches";
import { ProgressBar } from "./[id]/batch-progress";

export function BatchList() {
  const router = useRouter();
  const [list, setList] = useState<BatchSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ batches: BatchSummary[] }>("/listing-batches")
      .then((r) => setList(r.batches))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được danh sách lô"));
  }, []);

  const columns: Column<BatchSummary>[] = [
    {
      key: "batch",
      header: "Lô",
      render: (b) => (
        <div className="stack" style={{ gap: 2, minWidth: 0 }}>
          <Link href={`/publish/batches/${b.id}`} onClick={(e) => e.stopPropagation()}>{b.total} sản phẩm · {b.templateName}</Link>
          <span className="xs muted">{new Date(b.createdAt).toLocaleString("vi-VN")}{b.createdBy ? ` · ${b.createdBy}` : ""} · {b.status === "DRAFT" ? "Draft" : "Active"}</span>
        </div>
      ),
    },
    {
      key: "progress",
      header: "Tiến độ",
      width: 240,
      render: (b) => (
        <div className="stack" style={{ gap: 4 }}>
          <ProgressBar counts={b.counts} />
          <span className="xs muted">{b.counts.done} xong · {b.counts.failed} lỗi{b.counts.running ? ` · ${b.counts.running} đang chạy` : ""}</span>
        </div>
      ),
    },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Các lô đăng hàng loạt</h1>
          <p className="sub">Lô đăng từ Ideas TikTok, mới nhất trước (30 lô gần đây).</p>
        </div>
        <Link href="/ideas" className="btn btn-primary">Chọn sản phẩm ở Ideas</Link>
      </div>
      {error && <div role="alert" className="alert alert-danger">{error}</div>}
      {list === null ? (
        <p className="muted">Đang tải…</p>
      ) : list.length === 0 ? (
        <div className="card empty">
          <div className="title">Chưa có lô đăng nào</div>
          <p className="muted">Tick nhiều sản phẩm ở Ideas TikTok rồi bấm “Đăng hàng loạt”.</p>
        </div>
      ) : (
        <DataTable label="Lô đăng" columns={columns} rows={list} rowKey={(b) => b.id} onRowClick={(b) => router.push(`/publish/batches/${b.id}`)} />
      )}
    </>
  );
}
