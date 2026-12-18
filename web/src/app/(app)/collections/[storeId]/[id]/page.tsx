import type { Metadata } from "next";
import { CollectionEditor } from "../../collection-editor";

export const metadata: Metadata = { title: "Collection" };

export default function CollectionPage() {
  return <CollectionEditor />;
}
