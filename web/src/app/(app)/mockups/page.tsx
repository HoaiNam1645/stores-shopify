import type { Metadata } from "next";
import { Suspense } from "react";
import { MockupsHome } from "./mockups-home";

export const metadata: Metadata = { title: "Mockup" };

export default function MockupsPage() {
  return (
    <Suspense fallback={<p className="muted">Đang tải…</p>}>
      <MockupsHome />
    </Suspense>
  );
}
