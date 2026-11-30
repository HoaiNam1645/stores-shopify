import type { Metadata } from "next";
import { Suspense } from "react";
import { HistoryList } from "./history-list";

export const metadata: Metadata = { title: "Lịch sử đăng" };

export default function HistoryPage() {
  return (
    <Suspense fallback={<p className="muted">Đang tải…</p>}>
      <HistoryList />
    </Suspense>
  );
}
