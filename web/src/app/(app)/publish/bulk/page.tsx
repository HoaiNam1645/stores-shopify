import type { Metadata } from "next";
import { BulkPublish } from "./bulk-publish";

export const metadata: Metadata = { title: "Đăng hàng loạt" };

export default function BulkPublishPage() {
  return <BulkPublish />;
}
