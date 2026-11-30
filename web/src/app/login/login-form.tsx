"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api";
import type { User } from "@/lib/types";

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    try {
      const { user } = await api<{ user: User }>("/auth/login", {
        body: { email: form.get("email"), password: form.get("password") },
      });
      const next = params.get("next");
      const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/stores";
      router.replace(user.mustChangePassword ? "/change-password" : safeNext);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không đăng nhập được");
      setPending(false);
    }
  }

  return (
    <form className="card" onSubmit={onSubmit} style={{ padding: 32, gap: 20 }}>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 22 }}>Đăng nhập</h1>
        <p className="muted">Tài khoản do Admin cấp. Quên mật khẩu thì liên hệ Admin để đặt lại.</p>
      </div>
      {error && (
        <div role="alert" className="alert alert-danger">
          {error}
        </div>
      )}
      <div className="field">
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" autoComplete="username" required className="input" placeholder="ten@congty.com" />
      </div>
      <div className="field">
        <label htmlFor="password">Mật khẩu</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required className="input" />
      </div>
      <button type="submit" className="btn btn-primary" style={{ height: 44 }} disabled={pending}>
        {pending ? "Đang đăng nhập…" : "Đăng nhập"}
      </button>
    </form>
  );
}
