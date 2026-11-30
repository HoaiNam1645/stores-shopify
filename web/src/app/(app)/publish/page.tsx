import type { Metadata } from "next";
import { Suspense } from "react";
import { PublishNew } from "./publish-new";

export const metadata: Metadata = { title: "Đăng sản phẩm" };

export default function PublishPage() {
  return (
    <Suspense fallback={<p className="muted">Đang tải…</p>}>
      <PublishNew />
    </Suspense>
  );
}
