import type { Metadata } from "next";
import { AdminOnly } from "@/components/user-context";
import { NewTemplate } from "./new-template";

export const metadata: Metadata = { title: "Tạo template" };

export default function NewTemplatePage() {
  return (
    <AdminOnly>
      <NewTemplate />
    </AdminOnly>
  );
}
