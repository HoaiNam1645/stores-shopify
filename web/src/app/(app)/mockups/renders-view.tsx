"use client";

import { useEffect, useState } from "react";
import { ConfirmDialog, Modal } from "@/components/dialogs";
import { useUser } from "@/components/user-context";
import { api } from "@/lib/api";
import { downloadPost, fileSize, type MockupRender, type Scene } from "@/lib/mockup";
import { errText } from "./ui";

interface Page {
  renders: MockupRender[];
  total: number;
  page: number;
  pages: number;
}

/** Ảnh mockup đã tạo: lọc theo cảnh, xem lớn, tải một / tải ZIP nhiều ảnh, xoá một hoặc hàng loạt. */
export function RendersView() {
  const me = useUser();
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [sceneId, setSceneId] = useState("");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<Map<string, MockupRender>>(new Map());
  const [view, setView] = useState<MockupRender | null>(null);
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    api<{ scenes: Scene[] }>("/mockups/scenes").then((r) => setScenes(r.scenes)).catch(() => undefined);
  }, []);

  useEffect(() => {
    let alive = true;
    api<Page>(`/mockups/renders?q=${encodeURIComponent(query)}&sceneId=${encodeURIComponent(sceneId)}&page=${page}`)
      .then((r) => alive && setData((prev) => (page > 1 && prev ? { ...r, renders: [...prev.renders, ...r.renders] } : r)))
      .catch((err) => alive && setError(errText(err, "Không tải được ảnh")));
    return () => {
      alive = false;
    };
  }, [query, sceneId, page, reload]);

  const canDelete = (r: MockupRender) => me.role === "ADMIN" || r.createdById === me.id;
  const toggle = (r: MockupRender) =>
    setSelected((m) => {
      const n = new Map(m);
      if (n.has(r.id)) n.delete(r.id);
      else n.set(r.id, r);
      return n;
    });
  const shown = data?.renders ?? [];
  const allShown = shown.length > 0 && shown.every((r) => selected.has(r.id));

  async function zip() {
    setError(null);
    try {
      await downloadPost("/mockups/renders/zip", { ids: [...selected.keys()] }, "mockup.zip");
    } catch (err) {
      setError(errText(err, "Không tải được ZIP"));
    }
  }

  async function remove(ids: string[]) {
    setPending(true);
    setError(null);
    try {
      const r = await api<{ deleted: number }>("/mockups/renders/delete", { body: { ids } });
      setNotice(`Đã xoá ${r.deleted} ảnh.`);
      setSelected(new Map());
      setView(null);
      setPage(1);
      setData(null);
      setReload((n) => n + 1);
    } catch (err) {
      setError(errText(err, "Không xoá được"));
    } finally {
      setPending(false);
      setConfirm(null);
    }
  }

  const selectedList = [...selected.values()];
  const deletable = selectedList.every(canDelete);

  return (
    <div className="stack">
      <form
        className="ar-filters"
        onSubmit={(e) => {
          e.preventDefault();
          setData(null);
          setPage(1);
          setQuery(q.trim());
        }}
      >
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm theo tên file, mã mẫu" aria-label="Tìm ảnh mockup" />
        <select className="input" value={sceneId} aria-label="Cảnh" onChange={(e) => { setData(null); setPage(1); setSceneId(e.target.value); }}>
          <option value="">Mọi cảnh</option>
          {scenes.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
        <button type="submit" className="btn">Tìm</button>
      </form>
      {error && <div className="alert alert-danger">{error}</div>}
      {notice && <div className="alert alert-success" role="status">{notice}</div>}
      {data && data.total > 0 && (
        <div className="ar-bulk" role="region" aria-label="Thao tác hàng loạt">
          <span className="small">{selected.size ? `Đã chọn ${selected.size}` : `${data.total.toLocaleString("vi-VN")} ảnh`}</span>
          <button type="button" className="btn btn-sm" onClick={() => setSelected(allShown ? new Map() : new Map(shown.map((r) => [r.id, r])))}>{allShown ? "Bỏ chọn" : "Chọn tất cả đang hiện"}</button>
          {selected.size > 0 && (
            <>
              <button type="button" className="btn btn-sm" onClick={() => void zip()}>Tải {selected.size} ảnh (.zip)</button>
              <button type="button" className="btn btn-sm btn-danger-solid" disabled={!deletable} title={deletable ? undefined : "Chỉ xoá được ảnh mình tạo"} onClick={() => setConfirm([...selected.keys()])}>Xoá {selected.size} ảnh</button>
            </>
          )}
        </div>
      )}
      {!data ? (
        <p className="muted">Đang tải…</p>
      ) : data.total === 0 ? (
        <div className="card empty">
          <div className="title">Chưa có ảnh mockup</div>
          <p className="muted">Vào tab “Tạo mockup” để ghép thiết kế vào cảnh.</p>
        </div>
      ) : (
        <>
          <div className="ar-grid">
            {shown.map((r) => (
              <article key={r.id} className="ar-card" aria-label={r.filename}>
                <button type="button" className="ar-cover" onClick={() => setView(r)} aria-label={`Xem ${r.filename}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={r.thumbUrl} alt="" loading="lazy" />
                </button>
                <label className="ar-check">
                  <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r)} aria-label={`Chọn ${r.filename}`} />
                </label>
                <div className="ar-meta">
                  <span className="ar-name mk-ellipsis" title={r.filename}>{r.filename}</span>
                  <span className="xs muted">{r.sceneName} · {r.width}×{r.height} · {fileSize(r.bytes)}</span>
                </div>
              </article>
            ))}
          </div>
          {data.page < data.pages && (
            <button type="button" className="btn" style={{ alignSelf: "center" }} onClick={() => setPage((p) => p + 1)}>Tải thêm</button>
          )}
        </>
      )}

      <Modal open={!!view} title={view?.filename ?? ""} onClose={() => setView(null)} wide>
        {view && (
          <div className="stack" style={{ gap: 12 }}>
            <a href={view.url} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={view.url} alt={view.filename} className="mk-server-img" />
            </a>
            <dl className="dl">
              <div><dt>Cảnh</dt><dd>{view.sceneName}{view.sceneId ? "" : " (đã xoá)"}</dd></div>
              <div><dt>Thiết kế</dt><dd>{view.designs.map((d) => d.code ?? d.name).join(" + ")}</dd></div>
              <div><dt>Kích thước</dt><dd>{view.width}×{view.height} px · {view.format.toUpperCase()} · {fileSize(view.bytes)}</dd></div>
              <div><dt>Thời gian dựng</dt><dd>{view.ms} ms · {new Date(view.createdAt).toLocaleString("vi-VN")}</dd></div>
            </dl>
            <div className="modal-actions">
              {canDelete(view) && <button type="button" className="btn btn-danger" onClick={() => setConfirm([view.id])}>Xoá</button>}
              <a className="btn btn-primary" href={view.downloadUrl}>Tải ảnh</a>
            </div>
          </div>
        )}
      </Modal>
      <ConfirmDialog
        open={!!confirm}
        title={confirm && confirm.length > 1 ? `Xoá ${confirm.length} ảnh mockup?` : "Xoá ảnh mockup?"}
        confirmLabel="Xoá"
        danger
        pending={pending}
        onConfirm={() => confirm && void remove(confirm)}
        onCancel={() => setConfirm(null)}
      >
        File ảnh bị xoá khỏi máy chủ, không khôi phục được.
      </ConfirmDialog>
    </div>
  );
}
