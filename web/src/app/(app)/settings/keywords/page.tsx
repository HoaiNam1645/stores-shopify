import type { Metadata } from "next";
import { AdminOnly } from "@/components/user-context";
import { KeywordsManager } from "./keywords-manager";

export const metadata: Metadata = { title: "Từ khoá cấm" };

export default function KeywordsPage() {
  return (
    <AdminOnly>
      <KeywordsManager />
    </AdminOnly>
  );
}
