import type { Metadata } from "next";
import { AdminOnly } from "@/components/user-context";
import { NewStoreForm } from "./new-store-form";

export const metadata: Metadata = { title: "Thêm store" };

export default function NewStorePage() {
  return (
    <AdminOnly>
      <NewStoreForm />
    </AdminOnly>
  );
}
