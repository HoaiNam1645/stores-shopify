"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog, Modal } from "@/components/dialogs";
import { usePreview } from "@/components/image-preview";
import { useUser } from "@/components/user-context";
import { api, ApiError } from "@/lib/api";
import { AiChips, aiCounts, modeText, RefreshDialog, RefreshView, type AiCounts, type RefreshItem, type RefreshSummary } from "./refresh-view";
import { BRAND } from "@/lib/brand";

interface ArchiveCard {
  id: string;
  code: string;
  prefix: string;
  name: string;
  listName: string | null;
  imageCount: number;
  bytes: number;
  cover: string | null;
  /** Đã xác nhận dùng để làm lại mockup. */
  active: boolean;
  /** Ảnh nhỏ của bản làm mới đang giữ (null = chưa làm mới). */
  refreshed?: string | null;
  /** Số bản làm mới bằng AI theo trạng thái (null = chưa từng làm mới). */
  ai?: AiCounts | null;
}
interface ArchiveImage {
  id: string;
  name: string;
  mimeType: string;
  bytes: number;
  width: number | null;
  height: number | null;
  isCover: boolean;
  url: string;
  thumbUrl: string;
}
interface Board {
  id: string;
  shortLink: string;
  name: string;
  url: string;
  prefixes: string[];
  cards: number;
  images: number;
}
interface Facets {
  active?: number;
  refreshed?: number;
  boards?: { id: string; name: string; count: number }[];
  prefixes: { prefix: string; count: number }[];
  lists: { name: string; count: number }[];
  totals: { cards: number; images: number; bytes: number };
}
interface Run {
  id: string;
  status: "RUNNING" | "DONE" | "FAILED" | "STOPPED";
  boardId: string | null;
  totalCards: number;
  doneCards: number;
  images: number;
  bytes: number;
  failed: number;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

export function size(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Board Trello được cào (Admin): thêm bằng link, chọn mã từng board, cào riêng một board, bỏ khỏi danh sách. */
function BoardList({ boards, running, busy, onStart, onChanged }: { boards: Board[]; running: boolean; busy: boolean; onStart: (boardId?: string) => void; onChanged: () => void }) {
  const [form, setForm] = useState<{ board: Board | null; url: string; prefixes: string } | null>(null);
  const [remove, setRemove] = useState<Board | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!form) return;
    setPending(true);
    setError(null);
    try {
      if (form.board) await api(`/board-archive/boards/${encodeURIComponent(form.board.id)}`, { method: "PATCH", body: { prefixes: form.prefixes } });
      else await api("/board-archive/boards", { body: { url: form.url, prefixes: form.prefixes } });
      setForm(null);
      onChanged();
    } catch (err) {
      setError(errText(err, "Không lưu được board"));
    } finally {
      setPending(false);
    }
  }
  async function doRemove() {
    if (!remove) return;
    setPending(true);
    try {
      await api(`/board-archive/boards/${encodeURIComponent(remove.id)}`, { method: "DELETE" });
      setRemove(null);
      onChanged();
    } catch (err) {
      setRemove(null);
      setError(errText(err, "Không bỏ được board"));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="ar-boards" aria-label="Board Trello">
      <div className="ar-boards-head">
        <strong className="small">Board Trello ({boards.length})</strong>
        <button type="button" className="btn btn-sm" onClick={() => { setError(null); setForm({ board: null, url: "", prefixes: "FMP, SPT" }); }}>+ Thêm board</button>
      </div>
      {error && !form && <div role="alert" className="alert alert-danger">{error}</div>}
      {boards.length === 0 ? (
        <p className="small muted">Chưa có board nào. Bấm “+ Thêm board” và dán link board Trello.</p>
      ) : (
        <ul className="ar-board-list">
          {boards.map((b) => (
            <li key={b.id}>
              <div className="ar-board-info">
                <a href={b.url} target="_blank" rel="noreferrer noopener" className="small ar-name" title={b.name}><strong>{b.name}</strong> ↗</a>
                <span className="xs muted">
                  Mã: {b.prefixes.join(", ")} · {b.cards.toLocaleString("vi-VN")} mẫu · {b.images.toLocaleString("vi-VN")} ảnh
                </span>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button type="button" className="btn btn-sm" disabled={running || busy} onClick={() => onStart(b.id)} aria-label={`Cào ${b.name}`}>Cào</button>
                <button type="button" className="btn btn-sm" onClick={() => { setError(null); setForm({ board: b, url: b.url, prefixes: b.prefixes.join(", ") }); }} aria-label={`Sửa mã ${b.name}`}>Sửa mã</button>
                <button type="button" className="btn btn-sm btn-danger" disabled={running} onClick={() => setRemove(b)} aria-label={`Bỏ ${b.name}`}>Bỏ</button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Modal open={!!form} title={form?.board ? `Mã cần cào · ${form.board.name}` : "Thêm board Trello"} onClose={() => setForm(null)}>
        {form && (
          <form className="stack" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
            {!form.board && (
              <div className="field">
                <label htmlFor="ar-board-url">Link board</label>
                <input id="ar-board-url" className="input" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://trello.com/b/…" autoFocus />
                <span className="hint">Board phải xem được bằng tài khoản Trello đã cấu hình trên máy chủ.</span>
              </div>
            )}
            <div className="field">
              <label htmlFor="ar-board-prefixes">Mã cần cào</label>
              <input id="ar-board-prefixes" className="input" value={form.prefixes} onChange={(e) => setForm({ ...form, prefixes: e.target.value })} placeholder="FMP, SPT" />
              <span className="hint">Chỉ lấy card có tên bắt đầu bằng các mã này (ví dụ FMP125-…), cách nhau bằng dấu phẩy.</span>
            </div>
            {error && <div role="alert" className="alert alert-danger">{error}</div>}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setForm(null)} disabled={pending}>Huỷ</button>
              <button type="submit" className="btn btn-primary" disabled={pending || (!form.board && !form.url.trim()) || !form.prefixes.trim()}>
                {pending ? "Đang lưu…" : form.board ? "Lưu" : "Thêm board"}
              </button>
            </div>
          </form>
        )}
      </Modal>
      <ConfirmDialog open={!!remove} title={`Bỏ board “${remove?.name ?? ""}”?`} confirmLabel="Bỏ board" danger pending={pending} onConfirm={() => void doRemove()} onCancel={() => setRemove(null)}>
        Board không được cào nữa. Mẫu đã cào từ board này vẫn giữ trong kho.
      </ConfirmDialog>
    </section>
  );
}

/** Lần cào gần nhất; Admin quản lý board, bấm cào / dừng. Trong lúc cào, cập nhật tiến độ vài giây một lần. */
function ImportBar({ onProgress }: { onProgress: () => void }) {
  const admin = useUser().role === "ADMIN";
  const [state, setState] = useState<{ run: Run | null; running: boolean } | null>(null);
  const [boards, setBoards] = useState<Board[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const wasRunning = useRef(false);

  useEffect(() => {
    let alive = true;
    api<{ run: Run | null; running: boolean }>("/board-archive/import")
      .then((r) => {
        if (!alive) return;
        setState(r);
        // Cào xong: tải lại lưới một lần.
        if (wasRunning.current && !r.running) onProgress();
        wasRunning.current = r.running;
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- theo nhịp
  }, [tick]);

  const running = !!state?.running;
  // Danh sách board: lúc mở, khi sửa, và khi cào xong (số mẫu đổi).
  useEffect(() => {
    if (!admin || running) return;
    let alive = true;
    api<{ boards: Board[] }>("/board-archive/boards")
      .then((r) => alive && setBoards(r.boards))
      .catch((err) => alive && setError(errText(err, "Không tải được danh sách board")));
    return () => {
      alive = false;
    };
  }, [admin, running, tick]);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setTick((x) => x + 1), 4000);
    return () => clearInterval(t);
  }, [running]);

  async function start(boardId?: string) {
    setBusy(true);
    setError(null);
    try {
      await api("/board-archive/import", { method: "POST", body: boardId ? { boardId } : {} });
      setTick((x) => x + 1);
    } catch (err) {
      setError(errText(err, "Không bắt đầu được"));
    } finally {
      setBusy(false);
    }
  }
  async function stop() {
    setBusy(true);
    try {
      await api("/board-archive/import/stop", { method: "POST" });
      setTick((x) => x + 1);
    } catch (err) {
      setError(errText(err, "Không dừng được"));
    } finally {
      setBusy(false);
    }
  }

  const r = state?.run;
  const pct = r && r.totalCards ? Math.round((r.doneCards / r.totalCards) * 100) : 0;
  const runBoard = r?.boardId ? boards?.find((b) => b.id === r.boardId)?.name : null;
  const scope = runBoard ? ` (${runBoard})` : "";
  return (
    <div className="ar-import-wrap">
      <div className="ar-import">
        <div className="ar-import-info" role="status">
          {!state ? null : running && r ? (
            <>
              <strong>Đang cào từ Trello{scope}… {r.doneCards.toLocaleString("vi-VN")}/{r.totalCards.toLocaleString("vi-VN")} mẫu</strong>
              <div className="ar-progress" aria-hidden="true"><span style={{ width: `${pct}%` }} /></div>
              <span className="xs muted">{r.images.toLocaleString("vi-VN")} ảnh mới · {size(r.bytes)}{r.failed ? ` · ${r.failed} mẫu lỗi` : ""}</span>
            </>
          ) : r ? (
            <span className="small muted">
              Lần cào gần nhất{scope} {new Date(r.startedAt).toLocaleString("vi-VN")}:{" "}
              {r.status === "DONE" ? "xong" : r.status === "STOPPED" ? "đã dừng" : "lỗi"} · {r.doneCards}/{r.totalCards} mẫu, {r.images} ảnh mới{r.failed ? `, ${r.failed} mẫu lỗi` : ""}
              {r.status !== "DONE" && r.error ? ` (${r.error})` : ""}
            </span>
          ) : (
            <span className="small muted">Chưa cào lần nào.</span>
          )}
          {error && <span role="alert" className="small" style={{ color: "var(--danger)" }}>{error}</span>}
        </div>
        {admin && (running ? (
          <button type="button" className="btn btn-sm" onClick={() => void stop()} disabled={busy}>Dừng</button>
        ) : (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void start()} disabled={busy || !state || !boards?.length} title="Cào mọi board: lấy thêm mẫu mới, cào bù ảnh còn thiếu. Mẫu đã xoá không lấy lại.">
            {busy ? "Đang bắt đầu…" : boards && boards.length > 1 ? "Cào tất cả board" : r ? "Cào lại / cập nhật" : "Cào từ Trello"}
          </button>
        ))}
      </div>
      {admin && boards && <BoardList boards={boards} running={running} busy={busy} onStart={(id) => void start(id)} onChanged={() => { setTick((x) => x + 1); onProgress(); }} />}
    </div>
  );
}

type CardFull = ArchiveCard & { url: string; labels: string[]; boardName: string | null; images: ArchiveImage[]; refreshes?: RefreshItem[] };

function CardDetail({ id, onClose, onDelete, onActive, onRefresh }: { id: string; onClose: () => void; onDelete?: () => void; onActive: (ids: string[], active: boolean) => Promise<boolean>; onRefresh: () => void }) {
  const [busy, setBusy] = useState(false);
  const [card, setCard] = useState<CardFull | null>(null);
  const [error, setError] = useState<string | null>(null);
  const preview = usePreview();
  useEffect(() => {
    let alive = true;
    api<{ card: CardFull }>(`/board-archive/cards/${encodeURIComponent(id)}`)
      .then((r) => alive && setCard(r.card))
      .catch((err) => alive && setError(errText(err, "Không tải được mẫu")));
    return () => {
      alive = false;
    };
  }, [id]);

  return (
    <Modal open title={card ? card.code : "Mẫu"} onClose={onClose} wide>
      {error ? (
        <div role="alert" className="alert alert-danger">{error}</div>
      ) : !card ? (
        <p className="muted" role="status">Đang tải…</p>
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          <p className="small" style={{ overflowWrap: "anywhere" }}>
            {card.active && <span className="chip chip-success" style={{ marginRight: 6 }}>✓ Đã xác nhận</span>}
            {!!card.refreshes?.length && <span className="ar-ai" style={{ marginRight: 6 }} aria-label="Trạng thái AI"><span className="xs muted">✨ AI</span><AiChips c={aiCounts(card.refreshes)} /></span>}
            {card.name}
          </p>
          <p className="xs muted">
            {card.boardName ? `${card.boardName} · ` : ""}{card.listName ?? "—"} · {card.images.length} ảnh · {size(card.bytes)}
            {card.labels.length ? ` · ${card.labels.join(", ")}` : ""}
          </p>
          <ul className="ar-images" aria-label="Ảnh của mẫu">
            {card.images.map((i, k) => (
              <li key={i.id}>
                <button
                  type="button"
                  className="img-btn"
                  title="Xem ảnh"
                  aria-label={`Xem ảnh ${k + 1}`}
                  onClick={() => preview.open(card.images.map((x, n) => ({ src: x.url, alt: x.name, caption: `${card.code} · Ảnh ${n + 1}${x.isCover ? " (bìa)" : ""}${x.width && x.height ? ` · ${x.width}×${x.height}` : ""}` })), k)}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- ảnh lưu trữ */}
                  <img src={i.thumbUrl} alt={i.name} loading="lazy" />
                </button>
                <span className="xs">
                  {i.isCover && <span className="chip chip-neutral" style={{ marginRight: 4 }}>Ảnh bìa</span>}
                  {i.width && i.height ? `${i.width}×${i.height} · ` : ""}{size(i.bytes)}
                </span>
                <a className="xs" href={i.url} download={i.name}>Tải ảnh gốc</a>
              </li>
            ))}
          </ul>
          {!!card.refreshes?.length && (
            <>
              <strong className="small">Bản làm mới bằng AI ({card.refreshes.length})</strong>
              <ul className="ar-images" aria-label="Bản làm mới">
                {card.refreshes.map((r) => (
                  <li key={r.id}>
                    {r.resultFull ? (
                      <button
                        type="button"
                        className="img-btn"
                        title="Xem ảnh"
                        aria-label={`Xem bản làm mới ${card.code}`}
                        onClick={() => {
                          const done = card.refreshes!.filter((x) => x.resultFull);
                          preview.open(done.map((x) => ({ src: x.resultFull!, alt: `${card.code} ${modeText(x)}`, caption: `${card.code} · ${modeText(x)}${x.note ? ` · ${x.note}` : ""}` })), done.indexOf(r));
                        }}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element -- ảnh lưu trữ */}
                        <img src={r.result ?? r.resultFull} alt={`${card.code} ${modeText(r)}`} loading="lazy" />
                      </button>
                    ) : (
                      <span className="rf-empty xs muted">{r.status === "FAILED" ? "Lỗi" : "Đang chờ AI…"}</span>
                    )}
                    <span className="xs">
                      {r.kept === true ? <span className="chip chip-success" style={{ marginRight: 4 }}>✓ Đã giữ</span> : r.kept === false ? <span className="chip chip-neutral" style={{ marginRight: 4 }}>Đã bỏ</span> : r.status === "DONE" ? <span className="chip chip-warning" style={{ marginRight: 4 }}>Chờ duyệt</span> : null}
                      {modeText(r)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="modal-actions">
            <a className="btn" href={card.url} target="_blank" rel="noreferrer noopener">Mở trên Trello ↗</a>
            <button type="button" className="btn" onClick={onRefresh}>Làm mới bằng AI</button>
            {onDelete && <button type="button" className="btn btn-danger" onClick={onDelete}>Xoá mẫu</button>}
            <button
              type="button"
              className={card.active ? "btn" : "btn btn-primary"}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                if (await onActive([card.id], !card.active)) setCard({ ...card, active: !card.active });
                setBusy(false);
              }}
            >
              {card.active ? "Bỏ xác nhận" : "Xác nhận"}
            </button>
            <button type="button" className="btn" onClick={onClose}>Đóng</button>
          </div>
        </div>
      )}
      {preview.node}
    </Modal>
  );
}

/** Tab Trello: kho mẫu lịch cũ (chỉ ảnh) để làm lại mockup. Xem, chọn, xoá mẫu: mọi người dùng; quản lý board và cào: Admin. */
export function ArchiveView() {
  const router = useRouter();
  const params = useSearchParams();
  const view = params.get("view") === "refresh" ? "refresh" : "cards";
  const [pending, setPending] = useState<number | null>(null);
  useEffect(() => {
    api<RefreshSummary>("/board-archive/refresh/summary")
      .then((s) => setPending(s.counts.pending))
      .catch(() => undefined);
  }, [view]);
  const go = (v: "cards" | "refresh") => router.replace(`/list-ideas?source=archive${v === "refresh" ? "&view=refresh" : ""}`);
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="seg" role="tablist" aria-label="Kho mẫu Trello">
        <button type="button" role="tab" aria-selected={view === "cards"} className={view === "cards" ? "seg-on" : ""} onClick={() => go("cards")}>Kho mẫu</button>
        <button type="button" role="tab" aria-selected={view === "refresh"} className={view === "refresh" ? "seg-on" : ""} onClick={() => go("refresh")}>
          Làm mới bằng AI{pending ? <span className="tab-count">{pending.toLocaleString("vi-VN")} chờ duyệt</span> : null}
        </button>
      </div>
      {view === "refresh" ? <RefreshView /> : <ArchiveGrid onQueued={() => go("refresh")} />}
    </div>
  );
}

function ArchiveGrid({ onQueued }: { onQueued: () => void }) {
  const admin = useUser().role === "ADMIN";
  const [qInput, setQInput] = useState("");
  const [filter, setFilter] = useState({ q: "", prefix: "", list: "", board: "", active: "", refreshed: "" });
  const [refresh, setRefresh] = useState<string[] | null>(null);
  const [version, setVersion] = useState(0);
  const key = JSON.stringify({ ...filter, version });
  const [data, setData] = useState<{ key: string; cards: ArchiveCard[]; total: number; page: number; pages: number } | null>(null);
  const [facets, setFacets] = useState<Facets | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** Thông báo hoàn tác (giữa, cạnh dưới màn hình); undo = null thì chỉ báo, không có nút. */
  const [toast, setToast] = useState<{ text: string; undo: { ids: string[]; active: boolean } | null } | null>(null);

  // Tự ẩn sau vài giây; đang mở chi tiết mẫu thì chờ đóng rồi mới đếm (để còn kịp bấm hoàn tác).
  useEffect(() => {
    if (!toast || open) return;
    const t = setTimeout(() => setToast(null), toast.undo ? 10_000 : 4_000);
    return () => clearTimeout(t);
  }, [toast, open]);

  const qs = (page: number) => {
    const p = new URLSearchParams({ page: String(page) });
    if (filter.q) p.set("q", filter.q);
    if (filter.prefix) p.set("prefix", filter.prefix);
    if (filter.list) p.set("list", filter.list);
    if (filter.board) p.set("board", filter.board);
    if (filter.active) p.set("active", filter.active);
    if (filter.refreshed) p.set("refreshed", filter.refreshed);
    return p.toString();
  };

  useEffect(() => {
    let alive = true;
    Promise.all([
      api<{ cards: ArchiveCard[]; total: number; page: number; pages: number }>(`/board-archive/cards?${qs(1)}`),
      api<Facets>("/board-archive/facets"),
    ])
      .then(([r, f]) => {
        if (!alive) return;
        setData({ key, ...r });
        setFacets(f);
        setError(null);
      })
      .catch((err) => alive && setError(errText(err, "Không tải được kho mẫu")));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- theo bộ lọc
  }, [key]);

  async function loadMore() {
    if (!data) return;
    setMore(true);
    try {
      const r = await api<{ cards: ArchiveCard[]; total: number; page: number; pages: number }>(`/board-archive/cards?${qs(data.page + 1)}`);
      setData((d) => (d ? { ...d, ...r, cards: [...d.cards, ...r.cards.filter((c) => !d.cards.some((x) => x.id === c.id))] } : d));
    } catch (err) {
      setError(errText(err, "Không tải thêm được"));
    } finally {
      setMore(false);
    }
  }

  /** Xác nhận / bỏ xác nhận; trả true nếu thành công. Kèm thông báo hoàn tác (chỉ đảo lại các mẫu thật sự đổi). */
  async function setActive(ids: string[], active: boolean, undoing = false): Promise<boolean> {
    setError(null);
    const before = new Map((data?.cards ?? []).map((c) => [c.id, c.active] as const));
    const changed = ids.filter((id) => before.get(id) !== active);
    try {
      const r = await api<{ updated: number }>("/board-archive/cards/active", { body: { ids, active } });
      const n = r.updated.toLocaleString("vi-VN");
      setNotice(null);
      setToast(
        undoing
          ? { text: "Đã hoàn tác.", undo: null }
          : { text: active ? `Đã xác nhận ${n} mẫu để làm lại mockup.` : `Đã bỏ xác nhận ${n} mẫu.`, undo: changed.length ? { ids: changed, active: !active } : null },
      );
      setSelected(new Set());
      setVersion((v) => v + 1);
      return true;
    } catch (err) {
      setError(errText(err, "Không cập nhật được"));
      return false;
    }
  }

  async function doDelete() {
    if (!confirm) return;
    setDeleting(true);
    try {
      const r = await api<{ deleted: number }>("/board-archive/cards/delete", { body: { ids: confirm } });
      setNotice(`Đã xoá ${r.deleted.toLocaleString("vi-VN")} mẫu.`);
      setSelected((s) => new Set([...s].filter((id) => !confirm.includes(id))));
      setConfirm(null);
      setOpen(null);
      setVersion((v) => v + 1);
    } catch (err) {
      setError(errText(err, "Không xoá được"));
      setConfirm(null);
    } finally {
      setDeleting(false);
    }
  }

  const loading = !data || data.key !== key;
  const cards = data?.cards ?? [];
  const allOnPage = cards.length > 0 && cards.every((c) => selected.has(c.id));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const setF = (patch: Partial<typeof filter>) => {
    setFilter((f) => ({ ...f, ...patch }));
    setSelected(new Set());
  };

  return (
    <div className="stack" style={{ gap: 14 }}>
      <ImportBar onProgress={() => setVersion((v) => v + 1)} />

      {facets && (
        <p className="small muted">
          {facets.totals.cards.toLocaleString("vi-VN")} mẫu · {facets.totals.images.toLocaleString("vi-VN")} ảnh · {size(facets.totals.bytes)}
        </p>
      )}

      <form
        className="ar-filters"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setF({ q: qInput.trim() });
        }}
      >
        <input className="input" type="search" placeholder="Tìm mã hoặc tên (FMP125, madonna…)" aria-label="Tìm mẫu" value={qInput} onChange={(e) => setQInput(e.target.value)} />
        {facets?.boards && facets.boards.length > 1 && (
          <select className="input" aria-label="Board" value={filter.board} onChange={(e) => setF({ board: e.target.value })}>
            <option value="">Mọi board</option>
            {facets.boards.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.count})</option>)}
          </select>
        )}
        <select className="input" aria-label="Mã" value={filter.prefix} onChange={(e) => setF({ prefix: e.target.value })}>
          <option value="">Mọi mã</option>
          {facets?.prefixes.map((p) => <option key={p.prefix} value={p.prefix}>{p.prefix} ({p.count})</option>)}
        </select>
        <select className="input" aria-label="Trạng thái" value={filter.active} onChange={(e) => setF({ active: e.target.value })}>
          <option value="">Mọi trạng thái</option>
          <option value="1">Đã xác nhận{facets?.active !== undefined ? ` (${facets.active.toLocaleString("vi-VN")})` : ""}</option>
          <option value="0">Chưa xác nhận</option>
        </select>
        <select className="input" aria-label="Làm mới" value={filter.refreshed} onChange={(e) => setF({ refreshed: e.target.value })}>
          <option value="">Làm mới: tất cả</option>
          <option value="1">Đã làm mới{facets?.refreshed !== undefined ? ` (${facets.refreshed.toLocaleString("vi-VN")})` : ""}</option>
          <option value="0">Chưa làm mới</option>
        </select>
        <select className="input" aria-label="Danh sách" value={filter.list} onChange={(e) => setF({ list: e.target.value })}>
          <option value="">Mọi danh sách</option>
          {facets?.lists.map((l) => <option key={l.name} value={l.name}>{l.name} ({l.count})</option>)}
        </select>
        <button type="submit" className="btn">Tìm</button>
      </form>

      {notice && <div role="status" className="alert alert-success">{notice}</div>}
      {error && <div role="alert" className="alert alert-danger">{error}</div>}

      {cards.length > 0 && (
        <div className="ar-bulk">
          <label className="row small" style={{ gap: 6 }}>
            <input
              type="checkbox"
              checked={allOnPage}
              onChange={() =>
                setSelected((s) => {
                  const n = new Set(s);
                  for (const c of cards) {
                    if (allOnPage) n.delete(c.id);
                    else n.add(c.id);
                  }
                  return n;
                })
              }
            />
            Chọn tất cả đang hiện ({cards.length})
          </label>
          {selected.size > 0 && (
            <>
              <span className="small">Đã chọn {selected.size.toLocaleString("vi-VN")}</span>
              <button type="button" className="btn btn-sm" onClick={() => setSelected(new Set())}>Bỏ chọn</button>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void setActive([...selected], true)}>Xác nhận {selected.size.toLocaleString("vi-VN")} mẫu</button>
              {cards.some((c) => c.active && selected.has(c.id)) && (
                <button type="button" className="btn btn-sm" onClick={() => void setActive([...selected], false)}>Bỏ xác nhận</button>
              )}
              <button type="button" className="btn btn-sm" onClick={() => setRefresh([...selected])}>Làm mới {selected.size.toLocaleString("vi-VN")} mẫu bằng AI</button>
              <button type="button" className="btn btn-danger-solid btn-sm" onClick={() => setConfirm([...selected])}>Xoá {selected.size.toLocaleString("vi-VN")} mẫu</button>
            </>
          )}
        </div>
      )}

      {loading && !error ? (
        <p className="muted" role="status">Đang tải…</p>
      ) : cards.length === 0 ? (
        <div className="card empty">
          <div className="title">{filter.q || filter.prefix || filter.list || filter.board || filter.active || filter.refreshed ? "Không có mẫu khớp bộ lọc" : "Kho mẫu Trello trống"}</div>
          <p className="muted">{admin ? `Thêm board Trello rồi bấm “Cào” để lấy ảnh các mẫu về ${BRAND}.` : "Admin chưa cào mẫu nào."}</p>
        </div>
      ) : (
        <>
          <p className="xs muted">Hiện {cards.length.toLocaleString("vi-VN")}/{data!.total.toLocaleString("vi-VN")} mẫu</p>
          <ul className="ar-grid" aria-label="Mẫu Trello">
            {cards.map((c) => (
              <li key={c.id} className={selected.has(c.id) ? "ar-card on" : "ar-card"}>
                <button type="button" className="ar-cover" onClick={() => setOpen(c.id)} aria-label={`Xem ${c.code}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- ảnh lưu trữ */}
                  {c.cover ? <img src={c.cover} alt="" loading="lazy" /> : <span className="xs muted">Không có ảnh bìa</span>}
                </button>
                <input type="checkbox" className="ar-check" aria-label={`Chọn ${c.code}`} checked={selected.has(c.id)} onChange={() => toggle(c.id)} />
                <div className="ar-meta">
                  <strong className="small">
                    {c.code}
                    {c.active && <span className="chip chip-success ar-active" title="Đã xác nhận dùng để làm lại mockup">✓ Đã xác nhận</span>}
                  </strong>
                  {c.ai && (
                    <span className="ar-ai" aria-label={`AI ${c.code}`}>
                      <span className="xs muted">✨ AI</span>
                      <AiChips c={c.ai} />
                    </span>
                  )}
                  <span className="xs muted ar-name" title={c.name}>{c.name}</span>
                  <span className="xs muted">{c.imageCount} ảnh · {size(c.bytes)}</span>
                </div>
              </li>
            ))}
          </ul>
          {data!.page < data!.pages && (
            <div className="row" style={{ justifyContent: "center" }}>
              <button type="button" className="btn" onClick={() => void loadMore()} disabled={more}>{more ? "Đang tải…" : "Tải thêm"}</button>
            </div>
          )}
        </>
      )}

      {open && <CardDetail key={open} id={open} onClose={() => setOpen(null)} onDelete={() => setConfirm([open])} onActive={setActive} onRefresh={() => setRefresh([open])} />}
      <RefreshDialog
        ids={refresh}
        imageTotal={refresh ? refresh.reduce((t, id) => t + (cards.find((c) => c.id === id)?.imageCount ?? 1), 0) : undefined}
        onClose={() => setRefresh(null)}
        onDone={(queued, skipped) => {
          setRefresh(null);
          setOpen(null);
          setSelected(new Set());
          setNotice(`Đã gửi ${queued.toLocaleString("vi-VN")} ảnh cho AI làm mới${skipped ? ` (bỏ qua ${skipped.toLocaleString("vi-VN")}: đã có bản AI, đang làm hoặc không có ảnh)` : ""}.`);
          if (queued) onQueued();
        }}
      />
      <ConfirmDialog
        open={!!confirm}
        title={confirm && confirm.length > 1 ? `Xoá ${confirm.length.toLocaleString("vi-VN")} mẫu?` : "Xoá mẫu này?"}
        confirmLabel="Xoá"
        danger
        pending={deleting}
        onConfirm={() => void doDelete()}
        onCancel={() => setConfirm(null)}
      >
        Ảnh của mẫu bị xoá khỏi {BRAND} và lần cào sau không lấy lại. Card trên Trello không bị ảnh hưởng.
      </ConfirmDialog>
      {toast && (
        <div className="undo-toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              type="button"
              className="undo-toast-btn"
              onClick={() => {
                const u = toast.undo!;
                setToast(null);
                void setActive(u.ids, u.active, true);
              }}
            >
              Hoàn tác
            </button>
          )}
          <button type="button" className="undo-toast-close" aria-label="Đóng thông báo" onClick={() => setToast(null)}>×</button>
        </div>
      )}
    </div>
  );
}
