import type { Metadata } from "next";
import { AdminOnly } from "@/components/user-context";
import { MenuEditor } from "../../menu-editor";

export const metadata: Metadata = { title: "Tạo menu" };

export default function NewMenuPage() {
  return (
    <AdminOnly>
      <MenuEditor />
    </AdminOnly>
  );
}
