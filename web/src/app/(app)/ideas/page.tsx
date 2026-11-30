import type { Metadata } from "next";
import { Suspense } from "react";
import { IdeasBrowser } from "./ideas-browser";

export const metadata: Metadata = { title: "Ideas TikTok" };

export default function IdeasPage() {
  return (
    <Suspense fallback={<p className="muted">Đang tải…</p>}>
      <IdeasBrowser />
    </Suspense>
  );
}
