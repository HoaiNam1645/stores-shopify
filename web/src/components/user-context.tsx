"use client";

import { createContext, use, type ReactNode } from "react";
import type { User } from "@/lib/types";

const UserContext = createContext<User | null>(null);

export function UserProvider({ user, children }: { user: User; children: ReactNode }) {
  return <UserContext value={user}>{children}</UserContext>;
}

export function useUser(): User {
  const user = use(UserContext);
  if (!user) throw new Error("useUser phải nằm trong UserProvider");
  return user;
}

/** Ẩn trang với User. Backend vẫn chặn API bằng role; đây chỉ để giao diện rõ ràng. */
export function AdminOnly({ children }: { children: ReactNode }) {
  const user = useUser();
  if (user.role !== "ADMIN") {
    return (
      <div className="card empty">
        <div className="title">Chỉ Admin dùng được trang này</div>
        <p className="muted">Liên hệ Admin nếu bạn cần quyền.</p>
      </div>
    );
  }
  return <>{children}</>;
}
