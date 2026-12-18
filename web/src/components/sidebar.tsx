"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api } from "@/lib/api";
import type { User } from "@/lib/types";
import { Brand } from "./brand";

interface NavItem {
  label: string;
  href?: string;
  adminOnly?: boolean;
}

const MAIN: NavItem[] = [
  { label: "Store", href: "/stores" },
  { label: "Template", href: "/templates" },
  { label: "Collections", href: "/collections" },
  { label: "Menu", href: "/menus" },
  { label: "Ideas TikTok", href: "/ideas" },
  { label: "List Ideas", href: "/list-ideas" },
  { label: "Mockup", href: "/mockups" },
  { label: "Đăng sản phẩm", href: "/publish" },
  { label: "Lịch sử đăng", href: "/history" },
  { label: "Thống kê", href: "/analytics", adminOnly: true },
];

const ADMIN: NavItem[] = [{ label: "Tài khoản", href: "/settings/users" }, { label: "Từ khoá cấm", href: "/settings/keywords" }];

function NavList({ items, pathname }: { items: NavItem[]; pathname: string }) {
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 2 }}>
      {items.map((item) => {
        const base = { height: 36, padding: "0 10px", borderRadius: 6, display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 14, textDecoration: "none" } as const;
        if (!item.href) {
          return (
            <li key={item.label}>
              <span style={{ ...base, color: "var(--text-muted)" }} aria-disabled="true">
                {item.label}
                <span className="chip chip-neutral" style={{ height: 20, fontSize: 11 }}>Sắp có</span>
              </span>
            </li>
          );
        }
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <li key={item.label}>
            <Link
              href={item.href}
              aria-current={active ? "page" : undefined}
              style={{ ...base, background: active ? "var(--accent-soft)" : "transparent", color: active ? "var(--accent-text)" : "var(--text-2)", fontWeight: active ? 600 : 500 }}
            >
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function Sidebar({ user }: { user: User }) {
  const pathname = usePathname();
  const router = useRouter();
  const isAdmin = user.role === "ADMIN";

  async function logout() {
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/login");
    router.refresh();
  }

  return (
    <nav
      aria-label="Điều hướng chính"
      className="app-sidebar"
      style={{ flex: "1 1 240px", background: "var(--surface)", borderRight: "1px solid var(--border)", padding: "20px 12px", display: "flex", flexDirection: "column", gap: 24 }}
    >
      <div style={{ padding: "0 8px" }}>
        <Brand />
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div className="xs muted" style={{ padding: "0 10px", fontWeight: 600 }}>Vận hành</div>
        <NavList items={MAIN.filter((i) => isAdmin || !i.adminOnly)} pathname={pathname} />
      </div>
      {isAdmin && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div className="xs muted" style={{ padding: "0 10px", fontWeight: 600 }}>Quản trị</div>
          <NavList items={ADMIN} pathname={pathname} />
        </div>
      )}
      <div style={{ marginTop: "auto", display: "flex", alignItems: "center", gap: 10, padding: "12px 8px 0", borderTop: "1px solid var(--border)" }}>
        <div
          aria-hidden="true"
          style={{ width: 32, height: 32, borderRadius: "50%", background: "var(--accent-soft)", color: "var(--accent-text)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, fontWeight: 600, flex: "none" }}
        >
          {user.name.slice(0, 1).toUpperCase()}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="small" style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{user.name}</div>
          <div className="xs muted">{isAdmin ? "Admin" : "User"}</div>
        </div>
        <button type="button" className="btn-link xs" onClick={logout} style={{ color: "var(--text-muted)", border: 0, background: "none", cursor: "pointer" }}>
          Thoát
        </button>
      </div>
    </nav>
  );
}
