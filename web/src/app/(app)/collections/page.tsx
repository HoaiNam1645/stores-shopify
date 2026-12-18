import type { Metadata } from "next";
import { Suspense } from "react";
import { CollectionsList } from "./collections-list";

export const metadata: Metadata = { title: "Collections" };

export default function CollectionsPage() {
  return (
    <Suspense fallback={<p className="muted">Đang tải…</p>}>
      <CollectionsList />
    </Suspense>
  );
}
