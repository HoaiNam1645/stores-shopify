import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminOnly } from "@/components/user-context";
import { StoreAnalytics } from "./store-analytics";

export const metadata: Metadata = { title: "Thống kê store" };

/** id đọc bằng useParams trong component (không chờ params ở server, khung trang dựng sẵn được). */
export default function StoreAnalyticsPage() {
  return (
    <AdminOnly>
      <Suspense fallback={<p className="muted">Đang tải…</p>}>
        <StoreAnalytics />
      </Suspense>
    </AdminOnly>
  );
}
