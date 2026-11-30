import type { Metadata } from "next";
import { AdminOnly } from "@/components/user-context";
import { AnalyticsOverview } from "./overview";

export const metadata: Metadata = { title: "Thống kê" };

export default function AnalyticsPage() {
  return (
    <AdminOnly>
      <AnalyticsOverview />
    </AdminOnly>
  );
}
