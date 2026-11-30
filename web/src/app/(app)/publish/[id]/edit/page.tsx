import type { Metadata } from "next";
import { EditListing } from "./edit-listing";

export const metadata: Metadata = { title: "Sửa sản phẩm" };

export default function EditListingPage() {
  return <EditListing />;
}
