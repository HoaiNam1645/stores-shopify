"use client";

import { useEffect, useState, type FormEvent } from "react";
import { DataTable } from "@/components/data-table";
import { RowMenu } from "@/components/row-menu";
import { ConfirmDialog, TempPasswordDialog } from "@/components/dialogs";
import { useUser } from "@/components/user-context";
import { api, ApiError } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import type { Role, Store, User } from "@/lib/types";
import { AssignStoresDialog } from "./assign-stores-dialog";

type Pending =
  | { kind: "lock"; user: User }
  | { kind: "reset"; user: User }
  | { kind: "role"; user: User; role: Role }
  | null;

type Notice = { kind: "success" | "danger"; text: string } | null;

export function UsersManager() {
  const me = useUser();
  const [users, setUsers] = useState<User[] | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [confirm, setConfirm] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [temp, setTemp] = useState<{ email: string; password: string; title: string } | null>(null);
  const [form, setForm] = useState({ name: "", email: "", role: "USER" as Role });

  const [stores, setStores] = useState<Store[]>([]);
  const [assigning, setAssigning] = useState<User | null>(null);

  useEffect(() => {
    Promise.all([api<{ users: User[] }>("/users"), api<{ stores: Store[] }>("/stores")])
      .then(([u, s]) => {
        setUsers(u.users);
        setStores(s.stores);
      })
      .catch((err) =>
        setNotice({ kind: "danger", text: err instanceof ApiError ? err.message : "Không tải được danh sách tài khoản" }),
      );
  }, []);

  const storeName = (id: string) => stores.find((s) => s.id === id)?.name ?? "?";

  function replace(user: User) {
    setUsers((prev) => prev?.map((u) => (u.id === user.id ? user : u)) ?? null);
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const { user, tempPassword } = await api<{ user: User; tempPassword: string }>("/users", { body: form });
      setUsers((prev) => [...(prev ?? []), user]);
      setForm({ name: "", email: "", role: "USER" });
      setTemp({ email: user.email, password: tempPassword, title: "Đã tạo tài khoản" });
    } catch (err) {
      setNotice({ kind: "danger", text: err instanceof ApiError ? err.message : "Không tạo được tài khoản" });
    } finally {
      setBusy(false);
    }
  }

  async function unlock(user: User) {
    setNotice(null);
    try {
      const out = await api<{ user: User }>(`/users/${user.id}/unlock`, { method: "POST" });
      replace(out.user);
      setNotice({ kind: "success", text: `Đã mở khoá ${user.email}` });
    } catch (err) {
      setNotice({ kind: "danger", text: err instanceof ApiError ? err.message : "Không mở khoá được" });
    }
  }

  async function runConfirm() {
    if (!confirm) return;
    setBusy(true);
    setNotice(null);
    try {
      if (confirm.kind === "lock") {
        const out = await api<{ user: User }>(`/users/${confirm.user.id}/lock`, { method: "POST" });
        replace(out.user);
        setNotice({ kind: "success", text: `Đã khoá ${confirm.user.email}. Các phiên đang mở bị đăng xuất.` });
      } else if (confirm.kind === "reset") {
        const out = await api<{ user: User; tempPassword: string }>(`/users/${confirm.user.id}/reset-password`, { method: "POST" });
        replace(out.user);
        setTemp({ email: out.user.email, password: out.tempPassword, title: "Đã đặt lại mật khẩu" });
      } else {
        const out = await api<{ user: User }>(`/users/${confirm.user.id}`, { method: "PATCH", body: { role: confirm.role } });
        replace(out.user);
        setNotice({ kind: "success", text: `${confirm.user.email} giờ là ${confirm.role === "ADMIN" ? "Admin" : "User"}` });
      }
      setConfirm(null);
    } catch (err) {
      setNotice({ kind: "danger", text: err instanceof ApiError ? err.message : "Thao tác thất bại" });
      setConfirm(null);
    } finally {
      setBusy(false);
    }
  }

  const confirmText = (() => {
    if (!confirm) return { title: "", body: "", label: "" };
    if (confirm.kind === "lock") {
      return { title: `Khoá ${confirm.user.name}?`, body: "Người này bị đăng xuất ngay và không đăng nhập được cho tới khi mở khoá.", label: "Khoá" };
    }
    if (confirm.kind === "reset") {
      return { title: `Đặt lại mật khẩu cho ${confirm.user.name}?`, body: "Mật khẩu cũ hết hiệu lực, các phiên đang mở bị đăng xuất. Bạn sẽ nhận mật khẩu tạm để gửi cho họ.", label: "Đặt lại" };
    }
    return {
      title: `Đổi ${confirm.user.name} thành ${confirm.role === "ADMIN" ? "Admin" : "User"}?`,
      body: confirm.role === "ADMIN" ? "Admin quản lý được store, template, từ khoá cấm và tài khoản." : "User chỉ đăng sản phẩm từ template có sẵn.",
      label: "Đổi role",
    };
  })();

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Tài khoản</h1>
          <p className="sub">Admin cấu hình hệ thống. User dùng template có sẵn để đăng sản phẩm.</p>
        </div>
      </div>

      {notice && <div role={notice.kind === "danger" ? "alert" : "status"} className={`alert alert-${notice.kind}`}>{notice.text}</div>}

      <form className="card" onSubmit={create} aria-labelledby="add-title" style={{ gap: 14 }}>
        <h2 id="add-title">Thêm tài khoản</h2>
        <div className="row" style={{ alignItems: "flex-end" }}>
          <div className="field" style={{ flex: "1 1 200px" }}>
            <label htmlFor="u-name">Tên</label>
            <input id="u-name" className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={100} />
          </div>
          <div className="field" style={{ flex: "1 1 240px" }}>
            <label htmlFor="u-email">Email</label>
            <input id="u-email" type="email" className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
          </div>
          <div className="field" style={{ flex: "0 1 140px" }}>
            <label htmlFor="u-role">Role</label>
            <select id="u-role" className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
              <option value="USER">User</option>
              <option value="ADMIN">Admin</option>
            </select>
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy}>Tạo và sinh mật khẩu tạm</button>
        </div>
        <p className="xs muted">Người dùng phải đổi mật khẩu tạm ở lần đăng nhập đầu.</p>
      </form>

      {users === null ? (
        <p className="muted">Đang tải…</p>
      ) : (
        <DataTable
          label="Danh sách tài khoản"
          rows={users}
          rowKey={(u) => u.id}
          columns={[
            {
              key: "name",
              header: "Tên",
              render: (u) => (
                <>
                  <div style={{ fontWeight: 600 }}>{u.name}{u.id === me.id && <span className="muted" style={{ fontWeight: 400 }}> (bạn)</span>}</div>
                  <div className="small muted" title={u.email}>{u.email}</div>
                </>
              ),
            },
            {
              key: "role",
              header: "Role",
              width: 130,
              render: (u) => (
                <>
                  <label className="sr-only" htmlFor={`role-${u.id}`}>Role của {u.email}</label>
                  <select
                    id={`role-${u.id}`}
                    className="input"
                    style={{ height: 32, width: "100%", fontSize: 13 }}
                    value={u.role}
                    disabled={u.id === me.id || busy}
                    title={u.id === me.id ? "Không tự đổi role của mình" : undefined}
                    onChange={(e) => setConfirm({ kind: "role", user: u, role: e.target.value as Role })}
                  >
                    <option value="USER">User</option>
                    <option value="ADMIN">Admin</option>
                  </select>
                </>
              ),
            },
            {
              key: "stores",
              header: "Store được dùng",
              width: 220,
              render: (u) =>
                u.role === "ADMIN" ? (
                  <span className="muted small">Tất cả store</span>
                ) : (
                  <div className="row small" style={{ gap: 8, flexWrap: "nowrap" }}>
                    {u.storeIds?.length ? (
                      <span title={u.storeIds.map(storeName).join(", ")} style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                        {u.storeIds.length <= 2 ? u.storeIds.map(storeName).join(", ") : `${u.storeIds.length} store`}
                      </span>
                    ) : (
                      <span className="chip chip-warning">Chưa gán</span>
                    )}
                    <button type="button" className="btn btn-sm" onClick={() => setAssigning(u)} disabled={busy}>Gán</button>
                  </div>
                ),
            },
            {
              key: "status",
              header: "Trạng thái",
              width: 170,
              render: (u) =>
                u.status === "LOCKED" ? (
                  <span className="chip chip-danger">Đã khoá</span>
                ) : u.mustChangePassword ? (
                  <span className="chip chip-warning">Chờ đổi mật khẩu</span>
                ) : (
                  <span className="chip chip-success">Đang hoạt động</span>
                ),
            },
            { key: "last", header: "Đăng nhập", width: 140, muted: true, render: (u) => (u.lastLoginAt ? timeAgo(u.lastLoginAt) : "Chưa đăng nhập") },
            {
              key: "actions",
              header: "Thao tác",
              width: 72,
              actions: true,
              render: (u) =>
                u.id === me.id ? null : (
                  <RowMenu
                    label={`Thao tác cho ${u.email}`}
                    items={[
                      { label: "Đặt lại mật khẩu", onSelect: () => setConfirm({ kind: "reset", user: u }), disabled: busy },
                      u.status === "LOCKED"
                        ? { label: "Mở khoá", onSelect: () => unlock(u), disabled: busy }
                        : { label: "Khoá tài khoản", onSelect: () => setConfirm({ kind: "lock", user: u }), danger: true, disabled: busy },
                    ]}
                  />
                ),
            },
          ]}
        />
      )}

      <ConfirmDialog
        open={confirm !== null}
        title={confirmText.title}
        confirmLabel={confirmText.label}
        danger={confirm?.kind === "lock"}
        pending={busy}
        onConfirm={runConfirm}
        onCancel={() => setConfirm(null)}
      >
        {confirmText.body}
      </ConfirmDialog>
      <TempPasswordDialog info={temp} onClose={() => setTemp(null)} />
      <AssignStoresDialog
        user={assigning}
        stores={stores}
        onClose={() => setAssigning(null)}
        onSaved={(userId, storeIds) => {
          setUsers((prev) => prev?.map((x) => (x.id === userId ? { ...x, storeIds } : x)) ?? null);
          setNotice({ kind: "success", text: `Đã cập nhật store cho ${assigning?.email ?? "tài khoản"}` });
          setAssigning(null);
        }}
      />
    </>
  );
}
