"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog, Modal } from "@/components/dialogs";
import { useUser } from "@/components/user-context";
import { api } from "@/lib/api";
import { sendForm, type Scene } from "@/lib/mockup";
import { errText, SceneThumb } from "./ui";

/** Thư viện cảnh mockup: Admin tạo cảnh từ ảnh nền trống, sửa, xoá (một hoặc nhiều). */
export function ScenesView() {
  const admin = useUser().role === "ADMIN";
  const router = useRouter();
  const [scenes, setScenes] = useState<Scene[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [pending, setPending] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    api<{ scenes: Scene[] }>("/mockups/scenes")
      .then((r) => alive && setScenes(r.scenes))
      .catch((err) => alive && setError(errText(err, "Không tải được cảnh")));
    return () => {
      alive = false;
    };
  }, [reload]);

  async function create() {
    if (!file) return;
    setPending(true);
    setCreateError(null);
    const form = new FormData();
    form.append("file", file);
    form.append("name", name.trim());
    try {
      const r = await sendForm<{ scene: Scene }>("/mockups/scenes", form);
      router.push(`/mockups/scenes/${r.scene.id}`);
    } catch (err) {
      setCreateError(errText(err, "Không tạo được cảnh"));
      setPending(false);
    }
  }

  async function remove(ids: string[]) {
    setPending(true);
    try {
      await api("/mockups/scenes/delete", { body: { ids } });
      setSelected(new Set());
      setConfirm(null);
      setReload((n) => n + 1);
    } catch (err) {
      setError(errText(err, "Không xoá được"));
      setConfirm(null);
    } finally {
      setPending(false);
    }
  }

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <p className="muted small">Mỗi cảnh là một ảnh nền trống + các vùng đặt thiết kế (4 góc, lưới uốn). Thiết lập một lần, dùng cho mọi thiết kế.</p>
        {admin && <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>+ Cảnh mới</button>}
      </div>
      {error && <div className="alert alert-danger">{error}</div>}
      {admin && selected.size > 0 && (
        <div className="ar-bulk" role="region" aria-label="Thao tác hàng loạt">
          <span>Đã chọn {selected.size} cảnh</span>
          <button type="button" className="btn btn-sm" onClick={() => setSelected(new Set())}>Bỏ chọn</button>
          <button type="button" className="btn btn-sm btn-danger-solid" onClick={() => setConfirm([...selected])}>Xoá {selected.size} cảnh</button>
        </div>
      )}
      {!scenes ? (
        <p className="muted">Đang tải…</p>
      ) : scenes.length === 0 ? (
        <div className="card empty">
          <div className="title">Chưa có cảnh mockup</div>
          <p className="muted">{admin ? "Tải ảnh nền trống (tường, bàn, tờ lịch chưa in) để bắt đầu." : "Admin chưa tạo cảnh nào."}</p>
        </div>
      ) : (
        <div className="mk-scenes">
          {scenes.map((s) => (
            <article key={s.id} className="mk-scene-card" aria-label={s.name}>
              <Link href={`/mockups/scenes/${s.id}`} className="mk-scene-link">
                <SceneThumb scene={s} />
              </Link>
              {admin && (
                <label className="ar-check">
                  <input type="checkbox" checked={selected.has(s.id)} onChange={() => toggle(s.id)} aria-label={`Chọn ${s.name}`} />
                </label>
              )}
              <div className="mk-scene-meta">
                <Link href={`/mockups/scenes/${s.id}`} className="mk-scene-name">{s.name}</Link>
                <span className="xs muted">
                  {s.width}×{s.height} · {s.slots.length ? `${s.slots.length} vùng` : "chưa đặt vùng"} · {s.renders} ảnh đã tạo
                </span>
              </div>
              {admin && (
                <div className="row" style={{ gap: 6 }}>
                  <Link href={`/mockups/scenes/${s.id}`} className="btn btn-sm">Sửa</Link>
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => setConfirm([s.id])}>Xoá</button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      <Modal open={creating} title="Cảnh mockup mới" onClose={() => { setCreating(false); setFile(null); setName(""); setCreateError(null); }}>
        <div className="field">
          <label htmlFor="mk-new-name">Tên cảnh</label>
          <input id="mk-new-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ví dụ: Lịch treo tường gỗ" />
        </div>
        <div className="field">
          <span className="label">Ảnh nền trống</span>
          <div className="row">
            <button type="button" className="btn" onClick={() => input.current?.click()}>{file ? "Chọn ảnh khác" : "Chọn ảnh"}</button>
            <span className="small muted mk-ellipsis">{file ? file.name : "JPG, PNG, WebP; tối đa 60 MB"}</span>
          </div>
          <span className="hint">Ảnh cảnh chưa có thiết kế (tờ lịch trắng). Nếu ảnh đã có thiết kế cũ, hãy xoá thiết kế cũ bằng công cụ chỉnh ảnh trước.</span>
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/tiff" hidden aria-label="Ảnh nền" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
        </div>
        {createError && <div className="alert alert-danger">{createError}</div>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={() => setCreating(false)} disabled={pending}>Huỷ</button>
          <button type="button" className="btn btn-primary" onClick={() => void create()} disabled={!file || pending}>{pending ? "Đang tạo…" : "Tạo và đặt vùng"}</button>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!confirm}
        title={confirm && confirm.length > 1 ? `Xoá ${confirm.length} cảnh?` : "Xoá cảnh?"}
        confirmLabel="Xoá"
        danger
        pending={pending}
        onConfirm={() => confirm && void remove(confirm)}
        onCancel={() => setConfirm(null)}
      >
        Ảnh nền, mặt nạ, lớp phủ và vùng đã đặt bị xoá. Ảnh mockup đã tạo từ cảnh này vẫn giữ trong “Đã tạo”.
      </ConfirmDialog>
    </div>
  );
}
