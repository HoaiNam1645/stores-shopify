import type { Metadata } from "next";
import { AdminOnly } from "@/components/user-context";
import { UsersManager } from "./users-manager";

export const metadata: Metadata = { title: "Tài khoản" };

export default function UsersPage() {
  return (
    <AdminOnly>
      <UsersManager />
    </AdminOnly>
  );
}
