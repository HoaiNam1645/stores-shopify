import type { Metadata } from "next";
import { BatchProgress } from "./batch-progress";

export const metadata: Metadata = { title: "Lô đăng" };

export default function BatchPage() {
  return <BatchProgress />;
}
