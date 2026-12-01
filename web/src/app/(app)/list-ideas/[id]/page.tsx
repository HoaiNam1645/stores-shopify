import type { Metadata } from "next";
import { ListIdeaDetailView } from "./list-idea-detail";

export const metadata: Metadata = { title: "List Ideas · chi tiết sản phẩm" };

export default function ListIdeaDetailPage() {
  return <ListIdeaDetailView />;
}
