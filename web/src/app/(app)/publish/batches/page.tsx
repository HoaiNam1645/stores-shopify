import type { Metadata } from "next";
import { BatchList } from "./batch-list";

export const metadata: Metadata = { title: "Lô đăng hàng loạt" };

export default function BatchesPage() {
  return <BatchList />;
}
