import type { Metadata } from "next";
import { StoresList } from "./stores-list";

export const metadata: Metadata = { title: "Store" };

export default function StoresPage() {
  return <StoresList />;
}
