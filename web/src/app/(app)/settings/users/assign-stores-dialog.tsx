"use client";

import Link from "next/link";
import { useState } from "react";
import { Modal } from "@/components/dialogs";
import { api, ApiError } from "@/lib/api";
import type { Store, User } from "@/lib/types";

/** Chọn store một User được dùng. Lưu = đặt lại toàn bộ danh sách. */
export function AssignStoresDialog({
  user,
  stores,
  onClose,
  onSaved,
}: {
  user: User | null;
  stores: Store[];
  onClose: () => void;
  onSaved: (userId: string, storeIds: string[]) => void;
}) {
  return (
    <Modal open={user !== null} title={user ? `Store cho ${user.name}` : ""} onClose={onClose}>
      {user && <AssignForm key={user.id} user={user} stores={stores} onClose={onClose} onSaved={onSaved} />}
    </Modal>
  );
}

function AssignForm({
  user,
  stores,
  onClose,
  onSaved,
}: {
  user: User;
  stores: Store[];
  onClose: () => void;
  onSaved: (userId: string, storeIds: string[]) => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set(user.storeIds ?? []));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function save() {
    setPending(true);
    setError(null);
    try {
      const { storeIds } = await api<{ storeIds: string[] }>(`/users/${user.id}/stores`, {
        method: "PUT",
        body: { storeIds: [...selected] },
      });
      onSaved(user.id, storeIds);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không lưu được");
      setPending(false);
    }
  }

  return (
    <>
      <p className="small" style={{ color: "var(--text-2)" }}>
        {user.email} chỉ thấy và đăng sản phẩm lên các store được chọn.
      </p>
      {error && <div role="alert" className="alert alert-danger">{error}</div>}
      {stores.length === 0 ? (
        <p className="muted">
          Chưa có store nào. <Link href="/stores/new">Thêm store</Link>
        </p>
      ) : (
        <fieldset style={{ border: 0, margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 2, maxHeight: 320, overflowY: "auto" }}>
          <legend className="sr-only">Chọn store</legend>
          {stores.map((s) => (
            <label key={s.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 4px", cursor: "pointer" }}>
              <input type="checkbox" checked={selected.has(s.id)} onChange={() => toggle(s.id)} style={{ width: 18, height: 18, margin: 0 }} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ fontWeight: 500 }}>{s.name}</span>{" "}
                <span className="small muted">{s.domain}</span>
              </span>
              {s.status !== "CONNECTED" && <span className="chip chip-warning">Lỗi kết nối</span>}
            </label>
          ))}
        </fieldset>
      )}
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose} disabled={pending}>Huỷ</button>
        <button type="button" className="btn btn-primary" onClick={save} disabled={pending || stores.length === 0}>
          {pending ? "Đang lưu…" : `Lưu (${selected.size} store)`}
        </button>
      </div>
    </>
  );
}
