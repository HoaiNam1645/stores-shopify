import type { Metadata } from "next";
import { IdeaDetail } from "./idea-detail";

export const metadata: Metadata = { title: "Ideas · chi tiết sản phẩm" };

export default function IdeaDetailPage() {
  return <IdeaDetail />;
}
