import type { Metadata } from "next";
import { Suspense } from "react";
import { StoreProductView } from "./store-product";

export const metadata: Metadata = { title: "List Ideas · sản phẩm Shopify" };

export default function StoreProductPage() {
  return (
    <Suspense fallback={<p className="muted">Đang tải…</p>}>
      <StoreProductView />
    </Suspense>
  );
}
