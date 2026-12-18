import type { Metadata } from "next";
import { AdminOnly } from "@/components/user-context";
import { CollectionEditor } from "../../collection-editor";

export const metadata: Metadata = { title: "Tạo collection" };

export default function NewCollectionPage() {
  return (
    <AdminOnly>
      <CollectionEditor />
    </AdminOnly>
  );
}
