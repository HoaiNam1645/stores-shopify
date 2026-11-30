import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { Sidebar } from "@/components/sidebar";
import { UserProvider } from "@/components/user-context";
import { getCurrentUser } from "@/lib/session";

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<ShellFallback />}>
      <AuthedShell>{children}</AuthedShell>
    </Suspense>
  );
}

/** Đọc phiên ở request time (trong Suspense, theo yêu cầu của Cache Components). */
async function AuthedShell({ children }: { children: ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword) redirect("/change-password");
  return (
    <UserProvider user={user}>
      <div className="shell">
        <Sidebar user={user} />
        <main className="shell-main">{children}</main>
      </div>
    </UserProvider>
  );
}

function ShellFallback() {
  return (
    <div className="shell" aria-busy="true">
      <div style={{ flex: "1 1 240px", background: "var(--surface)", borderRight: "1px solid var(--border)" }} />
      <main className="shell-main">
        <p className="muted">Đang tải…</p>
      </main>
    </div>
  );
}
