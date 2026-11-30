import type { Metadata } from "next";
import { TemplateLoader } from "./template-loader";

export const metadata: Metadata = { title: "Template" };

export default function TemplatePage() {
  return <TemplateLoader />;
}
