import type { Metadata } from "next";
import { Suspense } from "react";
import { MenusList } from "./menus-list";

export const metadata: Metadata = { title: "Menu" };

export default function MenusPage() {
  return (
    <Suspense fallback={<p className="muted">Đang tải…</p>}>
      <MenusList />
    </Suspense>
  );
}
