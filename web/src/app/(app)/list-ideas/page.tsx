import type { Metadata } from "next";
import { Suspense } from "react";
import { ListIdeasBrowser } from "./list-ideas-browser";

export const metadata: Metadata = { title: "List Ideas" };

export default function ListIdeasPage() {
  return (
    <Suspense fallback={<p className="muted">Đang tải…</p>}>
      <ListIdeasBrowser />
    </Suspense>
  );
}
