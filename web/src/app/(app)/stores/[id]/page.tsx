import type { Metadata } from "next";
import { AdminOnly } from "@/components/user-context";
import { StoreDetail } from "./store-detail";

export const metadata: Metadata = { title: "Store" };

export default function StoreDetailPage() {
  return (
    <AdminOnly>
      <StoreDetail />
    </AdminOnly>
  );
}
