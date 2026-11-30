import type { Metadata } from "next";
import { AdminOnly } from "@/components/user-context";
import { TemplateImport } from "./template-import";

export const metadata: Metadata = { title: "Nhập template từ JSON" };

export default function TemplateImportPage() {
  return (
    <AdminOnly>
      <TemplateImport />
    </AdminOnly>
  );
}
