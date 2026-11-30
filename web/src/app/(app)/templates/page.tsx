import type { Metadata } from "next";
import { TemplatesList } from "./templates-list";

export const metadata: Metadata = { title: "Template" };

export default function TemplatesPage() {
  return <TemplatesList />;
}
