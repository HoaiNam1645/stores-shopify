import type { Metadata } from "next";
import { Brand } from "@/components/brand";
import { ChangePasswordForm } from "./change-password-form";

export const metadata: Metadata = { title: "Đổi mật khẩu" };

export default function ChangePasswordPage() {
  return (
    <main style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: "48px 16px" }}>
      <div style={{ width: "100%", maxWidth: 420 }} className="stack">
        <Brand />
        <ChangePasswordForm />
      </div>
    </main>
  );
}
