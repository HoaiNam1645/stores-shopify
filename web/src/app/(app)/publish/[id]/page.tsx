import type { Metadata } from "next";
import { PublishResult } from "./publish-result";

export const metadata: Metadata = { title: "Kết quả đăng" };

export default function PublishResultPage() {
  return <PublishResult />;
}
