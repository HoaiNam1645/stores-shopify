import "server-only";
import { cookies } from "next/headers";
import type { User } from "./types";

const API_URL = process.env.API_URL ?? "http://localhost:4000";

/** Hỏi backend người dùng hiện tại. null = chưa đăng nhập hoặc phiên không còn hiệu lực. */
export async function getCurrentUser(): Promise<User | null> {
  const cookieHeader = (await cookies()).toString();
  if (!cookieHeader.includes("mc_session=")) return null;
  const res = await fetch(`${API_URL}/api/auth/me`, {
    headers: { cookie: cookieHeader },
    cache: "no-store",
  });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`Không đọc được phiên đăng nhập (${res.status})`);
  const body = (await res.json()) as { user: User };
  return body.user;
}
