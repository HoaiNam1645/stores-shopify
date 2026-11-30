"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Modal } from "@/components/dialogs";
import { api, ApiError } from "@/lib/api";
import type { User } from "@/lib/types";

/** User được dùng store: bảng người đang có quyền + hộp "Gán user" để chọn từ toàn bộ User. */
export function StoreMembers({ storeId, onSaved }: { storeId: string; onSaved: (count: number) => void }) {
  const [allUsers, setAllUsers] = useState<User[] | null>(null);
  const [members, setMembers] = useState<User[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api<{ users: User[] }>("/users"), api<{ users: User[] }>(`/stores/${storeId}/members`)])
      .then(([all, m]) => {
        setAllUsers(all.users.filter((u) => u.role === "USER"));
        setMembers(m.users);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được danh sách người dùng"));
  }, [storeId]);

  async function saveIds(ids: string[]): Promise<boolean> {
    setError(null);
    try {
      const { users } = await api<{ users: User[] }>(`/stores/${storeId}/members`, { method: "PUT", body: { userIds: ids } });
      setMembers(users);
      onSaved(users.length);
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không lưu được");
      return false;
    }
  }

  async function remove(id: string) {
    setRemoving(id);
    await saveIds(members.filter((m) => m.id !== id).map((m) => m.id));
    setRemoving(null);
  }

  return (
    <section className="card" aria-labelledby="members-title">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <div className="stack" style={{ gap: 4, flex: "1 1 240px" }}>
          <h2 id="members-title">Người được dùng store</h2>
          <p className="small muted">Chỉ User được gán mới thấy và đăng sản phẩm lên store này. Admin luôn dùng được mọi store.</p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setPicking(true)} disabled={allUsers === null}>
          Gán user
        </button>
      </div>

      {error && <div role="alert" className="alert alert-danger">{error}</div>}
      {allUsers === null && !error && <p className="muted">Đang tải…</p>}

      {allUsers !== null && members.length === 0 && (
        <p className="muted small">Chưa gán User nào. Bấm “Gán user” để cấp quyền.</p>
      )}

      {members.length > 0 && (
        <div style={{ border: "1px solid var(--border)", borderRadius: 8, maxHeight: 320, overflowY: "auto" }}>
          <table className="table" style={{ fontSize: 13 }}>
            <thead style={{ position: "sticky", top: 0, background: "var(--surface)" }}>
              <tr>
                <th style={{ padding: "8px 12px" }}>Người dùng ({members.length})</th>
                <th style={{ padding: "8px 12px" }}>Trạng thái</th>
                <th style={{ padding: "8px 12px" }}><span className="sr-only">Thao tác</span></th>
              </tr>
            </thead>
            <tbody>
              {members.map((u) => (
                <tr key={u.id}>
                  <td style={{ padding: "8px 12px" }}>
                    <div style={{ fontWeight: 500 }}>{u.name}</div>
                    <div className="xs muted">{u.email}</div>
                  </td>
                  <td style={{ padding: "8px 12px" }}>
                    {u.status === "LOCKED" ? <span className="chip chip-danger">Đã khoá</span> : <span className="chip chip-success">Hoạt động</span>}
                  </td>
                  <td className="actions" style={{ padding: "8px 12px" }}>
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => remove(u.id)} disabled={removing !== null} aria-label={`Bỏ quyền của ${u.email}`}>
                      {removing === u.id ? "Đang bỏ…" : "Bỏ"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={picking} title="Gán user cho store" onClose={() => setPicking(false)} wide>
        {picking && allUsers && (
          <UserPicker
            users={allUsers}
            initial={members.map((m) => m.id)}
            onCancel={() => setPicking(false)}
            onSave={async (ids) => {
              if (await saveIds(ids)) setPicking(false);
            }}
          />
        )}
      </Modal>
    </section>
  );
}

function UserPicker({
  users,
  initial,
  onCancel,
  onSave,
}: {
  users: User[];
  initial: string[];
  onCancel: () => void;
  onSave: (ids: string[]) => Promise<void>;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set(initial));
  const [query, setQuery] = useState("");
  const [onlySelected, setOnlySelected] = useState(false);
  const [pending, setPending] = useState(false);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users.filter(
      (u) => (!q || u.name.toLowerCase().includes(q) || u.email.includes(q)) && (!onlySelected || selected.has(u.id)),
    );
  }, [users, query, onlySelected, selected]);

  const allVisibleSelected = visible.length > 0 && visible.every((u) => selected.has(u.id));

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllVisible() {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const u of visible) {
        if (allVisibleSelected) next.delete(u.id);
        else next.add(u.id);
      }
      return next;
    });
  }

  if (users.length === 0) {
    return (
      <>
        <p className="muted">
          Chưa có tài khoản User nào. <Link href="/settings/users">Tạo tài khoản</Link>
        </p>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onCancel}>Đóng</button>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="row">
        <label htmlFor="member-search" className="sr-only">Tìm user</label>
        <input
          id="member-search"
          type="search"
          className="input"
          placeholder="Tìm theo tên hoặc email"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{ flex: "1 1 240px" }}
          autoFocus
        />
        <label className="small" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <input type="checkbox" checked={onlySelected} onChange={(e) => setOnlySelected(e.target.checked)} style={{ margin: 0 }} />
          Chỉ người đã chọn
        </label>
      </div>

      <div style={{ border: "1px solid var(--border)", borderRadius: 8, height: 360, overflowY: "auto" }}>
        <table className="table" style={{ fontSize: 13 }}>
          <thead style={{ position: "sticky", top: 0, background: "var(--surface)", zIndex: 1 }}>
            <tr>
              <th style={{ width: 40, padding: "8px 12px" }}>
                <input
                  type="checkbox"
                  aria-label="Chọn tất cả người đang hiện"
                  checked={allVisibleSelected}
                  onChange={toggleAllVisible}
                  disabled={visible.length === 0}
                  style={{ width: 16, height: 16, margin: 0 }}
                />
              </th>
              <th style={{ padding: "8px 12px" }}>Tên</th>
              <th style={{ padding: "8px 12px" }}>Email</th>
              <th style={{ padding: "8px 12px" }}>Trạng thái</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((u) => (
              <tr key={u.id} onClick={() => toggle(u.id)} style={{ cursor: "pointer", background: selected.has(u.id) ? "var(--accent-select)" : undefined }}>
                <td style={{ padding: "8px 12px" }}>
                  <input
                    type="checkbox"
                    aria-label={`Chọn ${u.email}`}
                    checked={selected.has(u.id)}
                    onChange={() => toggle(u.id)}
                    onClick={(e) => e.stopPropagation()}
                    style={{ width: 16, height: 16, margin: 0 }}
                  />
                </td>
                <td style={{ padding: "8px 12px", fontWeight: 500 }}>{u.name}</td>
                <td style={{ padding: "8px 12px" }} className="muted">{u.email}</td>
                <td style={{ padding: "8px 12px" }}>
                  {u.status === "LOCKED" ? <span className="chip chip-danger">Đã khoá</span> : <span className="chip chip-success">Hoạt động</span>}
                </td>
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={4} className="muted" style={{ textAlign: "center", padding: 24 }}>Không có user khớp</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="modal-actions" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <span className="small muted">Đã chọn {selected.size} / {users.length} user</span>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn" onClick={onCancel} disabled={pending}>Huỷ</button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={async () => {
              setPending(true);
              await onSave([...selected]);
              setPending(false);
            }}
          >
            {pending ? "Đang lưu…" : "Lưu quyền"}
          </button>
        </div>
      </div>
    </>
  );
}
