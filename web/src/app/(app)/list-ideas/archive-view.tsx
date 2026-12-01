"use client";

import { useEffect, useRef, useState } from "react";
import { ConfirmDialog, Modal } from "@/components/dialogs";
import { useUser } from "@/components/user-context";
import { api, ApiError } from "@/lib/api";

interface ArchiveCard {
  id: string;
  code: string;
  prefix: string;
  name: string;
  listName: string | null;
  imageCount: number;
  bytes: number;
  cover: string | null;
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
interface Facets {
  prefixes: { prefix: string; count: number }[];
  lists: { name: string; count: number }[];
  totals: { cards: number; images: number; bytes: number };
}
interface Run {
  id: string;
  status: "RUNNING" | "DONE" | "FAILED" | "STOPPED";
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

/** Lần cào gần nhất; Admin bấm cào / dừng. Trong lúc cào, cập nhật tiến độ vài giây một lần. */
function ImportBar({ onProgress }: { onProgress: () => void }) {
  const admin = useUser().role === "ADMIN";
  const [state, setState] = useState<{ run: Run | null; running: boolean } | null>(null);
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
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setTick((x) => x + 1), 4000);
    return () => clearInterval(t);
  }, [running]);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      await api("/board-archive/import", { method: "POST" });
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
  return (
    <div className="ar-import">
      <div className="ar-import-info" role="status">
        {!state ? null : running && r ? (
          <>
            <strong>Đang cào từ Trello… {r.doneCards.toLocaleString("vi-VN")}/{r.totalCards.toLocaleString("vi-VN")} mẫu</strong>
            <div className="ar-progress" aria-hidden="true"><span style={{ width: `${pct}%` }} /></div>
            <span className="xs muted">{r.images.toLocaleString("vi-VN")} ảnh mới · {size(r.bytes)}{r.failed ? ` · ${r.failed} mẫu lỗi` : ""}</span>
          </>
        ) : r ? (
          <span className="small muted">
            Lần cào gần nhất {new Date(r.startedAt).toLocaleString("vi-VN")}:{" "}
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
        <button type="button" className="btn btn-primary btn-sm" onClick={() => void start()} disabled={busy || !state} title="Lấy thêm mẫu mới, cào bù ảnh còn thiếu. Mẫu đã xoá không lấy lại.">
          {busy ? "Đang bắt đầu…" : r ? "Cào lại / cập nhật" : "Cào từ Trello"}
        </button>
      ))}
    </div>
  );
}

function CardDetail({ id, onClose, onDelete }: { id: string; onClose: () => void; onDelete?: () => void }) {
  const [card, setCard] = useState<(ArchiveCard & { url: string; labels: string[]; images: ArchiveImage[] }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api<{ card: ArchiveCard & { url: string; labels: string[]; images: ArchiveImage[] } }>(`/board-archive/cards/${encodeURIComponent(id)}`)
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
          <p className="small" style={{ overflowWrap: "anywhere" }}>{card.name}</p>
          <p className="xs muted">
            {card.listName ?? "—"} · {card.images.length} ảnh · {size(card.bytes)}
            {card.labels.length ? ` · ${card.labels.join(", ")}` : ""}
          </p>
          <ul className="ar-images" aria-label="Ảnh của mẫu">
            {card.images.map((i) => (
              <li key={i.id}>
                <a href={i.url} target="_blank" rel="noreferrer" title="Mở ảnh gốc">
                  {/* eslint-disable-next-line @next/next/no-img-element -- ảnh lưu trữ */}
                  <img src={i.thumbUrl} alt={i.name} loading="lazy" />
                </a>
                <span className="xs">
                  {i.isCover && <span className="chip chip-neutral" style={{ marginRight: 4 }}>Ảnh bìa</span>}
                  {i.width && i.height ? `${i.width}×${i.height} · ` : ""}{size(i.bytes)}
                </span>
                <a className="xs" href={i.url} download={i.name}>Tải ảnh gốc</a>
              </li>
            ))}
          </ul>
          <div className="modal-actions">
            <a className="btn" href={card.url} target="_blank" rel="noreferrer noopener">Mở trên Trello ↗</a>
            {onDelete && <button type="button" className="btn btn-danger" onClick={onDelete}>Xoá mẫu</button>}
            <button type="button" className="btn" onClick={onClose}>Đóng</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Tab Trello: kho mẫu lịch cũ (chỉ ảnh) để làm lại mockup. Xem: mọi người dùng; cào và xoá: Admin. */
export function ArchiveView() {
  const admin = useUser().role === "ADMIN";
  const [qInput, setQInput] = useState("");
  const [filter, setFilter] = useState({ q: "", prefix: "", list: "" });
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

  const qs = (page: number) => {
    const p = new URLSearchParams({ page: String(page) });
    if (filter.q) p.set("q", filter.q);
    if (filter.prefix) p.set("prefix", filter.prefix);
    if (filter.list) p.set("list", filter.list);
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
        <select className="input" aria-label="Mã" value={filter.prefix} onChange={(e) => setF({ prefix: e.target.value })}>
          <option value="">Mọi mã</option>
          {facets?.prefixes.map((p) => <option key={p.prefix} value={p.prefix}>{p.prefix} ({p.count})</option>)}
        </select>
        <select className="input" aria-label="Danh sách" value={filter.list} onChange={(e) => setF({ list: e.target.value })}>
          <option value="">Mọi danh sách</option>
          {facets?.lists.map((l) => <option key={l.name} value={l.name}>{l.name} ({l.count})</option>)}
        </select>
        <button type="submit" className="btn">Tìm</button>
      </form>

      {notice && <div role="status" className="alert alert-success">{notice}</div>}
      {error && <div role="alert" className="alert alert-danger">{error}</div>}

      {admin && cards.length > 0 && (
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
              <button type="button" className="btn btn-danger-solid btn-sm" onClick={() => setConfirm([...selected])}>Xoá {selected.size.toLocaleString("vi-VN")} mẫu</button>
            </>
          )}
        </div>
      )}

      {loading && !error ? (
        <p className="muted" role="status">Đang tải…</p>
      ) : cards.length === 0 ? (
        <div className="card empty">
          <div className="title">{filter.q || filter.prefix || filter.list ? "Không có mẫu khớp bộ lọc" : "Kho mẫu Trello trống"}</div>
          <p className="muted">{admin ? "Bấm “Cào từ Trello” để lấy ảnh các mẫu FMP, SPT, CRT về Macor." : "Admin chưa cào mẫu nào."}</p>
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
                {admin && (
                  <input type="checkbox" className="ar-check" aria-label={`Chọn ${c.code}`} checked={selected.has(c.id)} onChange={() => toggle(c.id)} />
                )}
                <div className="ar-meta">
                  <strong className="small">{c.code}</strong>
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

      {open && <CardDetail key={open} id={open} onClose={() => setOpen(null)} onDelete={admin ? () => setConfirm([open]) : undefined} />}
      <ConfirmDialog
        open={!!confirm}
        title={confirm && confirm.length > 1 ? `Xoá ${confirm.length.toLocaleString("vi-VN")} mẫu?` : "Xoá mẫu này?"}
        confirmLabel="Xoá"
        danger
        pending={deleting}
        onConfirm={() => void doDelete()}
        onCancel={() => setConfirm(null)}
      >
        Ảnh của mẫu bị xoá khỏi Macor và lần cào sau không lấy lại. Card trên Trello không bị ảnh hưởng.
      </ConfirmDialog>
    </div>
  );
}
