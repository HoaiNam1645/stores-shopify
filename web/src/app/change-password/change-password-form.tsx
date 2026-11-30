"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api";

const MIN = 10;

export function ChangePasswordForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const currentPassword = String(form.get("current") ?? "");
    const newPassword = String(form.get("new") ?? "");
    if (newPassword.length < MIN) return setError(`Mật khẩu mới tối thiểu ${MIN} ký tự`);
    if (newPassword !== form.get("confirm")) return setError("Hai lần nhập mật khẩu mới không khớp");
    setPending(true);
    setError(null);
    try {
      await api("/auth/change-password", { body: { currentPassword, newPassword } });
      router.replace("/stores");
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không đổi được mật khẩu");
      setPending(false);
    }
  }

  return (
    <form className="card" onSubmit={onSubmit} style={{ padding: 32, gap: 18 }}>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 22 }}>Đổi mật khẩu</h1>
        <p className="muted">Nhập mật khẩu tạm Admin đã cấp (hoặc mật khẩu hiện tại), rồi đặt mật khẩu mới.</p>
      </div>
      {error && (
        <div role="alert" className="alert alert-danger">
          {error}
        </div>
      )}
      <div className="field">
        <label htmlFor="current">Mật khẩu hiện tại</label>
        <input id="current" name="current" type="password" autoComplete="current-password" required className="input" />
      </div>
      <div className="field">
        <label htmlFor="new">Mật khẩu mới</label>
        <input id="new" name="new" type="password" autoComplete="new-password" required minLength={MIN} className="input" aria-describedby="new-hint" />
        <span id="new-hint" className="hint">Tối thiểu {MIN} ký tự</span>
      </div>
      <div className="field">
        <label htmlFor="confirm">Nhập lại mật khẩu mới</label>
        <input id="confirm" name="confirm" type="password" autoComplete="new-password" required className="input" />
      </div>
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? "Đang lưu…" : "Lưu và vào hệ thống"}
      </button>
    </form>
  );
}
