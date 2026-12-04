"use client";

import { useCallback, useEffect, useState } from "react";
import { Modal } from "@/components/dialogs";
import { usePreview } from "@/components/image-preview";
import { api, ApiError } from "@/lib/api";

export interface RefreshItem {
  id: string;
  cardId: string;
  /** Ảnh gốc (ảnh của mẫu) mà bản này làm lại. */
  sourceId: string;
  code: string;
  name: string;
  status: "QUEUED" | "RUNNING" | "DONE" | "FAILED";
  mode: "year" | "clean" | "custom";
  year: number | null;
  note: string | null;
  error: string | null;
  /** null = chưa duyệt. */
  kept: boolean | null;
  width: number | null;
  height: number | null;
  /** Chi phí AI (USD) của lần làm này; null = chưa chạy / không đo được. */
  costUsd: number | null;
  createdAt: string;
  finishedAt: string | null;
  source: string;
  sourceFull: string;
  result: string | null;
  resultFull: string | null;
}
export interface RefreshSummary {
  configured: boolean;
  model: string | null;
  defaultYear: number;
  /** Hàng đợi tạm dừng (key sai, hết tiền…). */
  paused: { reason: string; at: string } | null;
  counts: { queued: number; running: number; pending: number; kept: number; rejected: number; failed: number };
  /** perImageUsd: trung bình các bản đã đo, measured = false thì là mức ước tính mặc định. */
  cost: { totalUsd: number; images: number; perImageUsd: number; measured: boolean };
}

const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);
const n = (v: number) => v.toLocaleString("vi-VN");
export const usd = (v: number) => `${v.toLocaleString("vi-VN", { minimumFractionDigits: v < 1 ? 3 : 2, maximumFractionDigits: v < 1 ? 3 : 2 })} USD`;

export function modeText(i: Pick<RefreshItem, "mode" | "year">): string {
  return i.mode === "year" ? `Đổi năm → ${i.year}` : i.mode === "clean" ? "Xoá ngày tháng" : "Theo yêu cầu";
}

interface PickImage {
  id: string;
  thumbUrl: string;
  isCover: boolean;
  width: number | null;
  height: number | null;
}

/** Trạng thái bản AI của từng ảnh gốc: đang làm, hoặc đã có bản (chờ duyệt / đã giữ). */
function aiState(refreshes: RefreshItem[]): Map<string, "busy" | "done"> {
  const m = new Map<string, "busy" | "done">();
  for (const r of refreshes) {
    if (r.status === "QUEUED" || r.status === "RUNNING") m.set(r.sourceId, "busy");
    else if (r.status === "DONE" && r.kept !== false && m.get(r.sourceId) !== "busy") m.set(r.sourceId, "done");
  }
  return m;
}

/**
 * Hộp thoại tạo yêu cầu làm mới. Một mẫu: chọn các ảnh của mẫu cần làm (mặc định các ảnh chưa có bản AI).
 * Nhiều mẫu: AI làm mọi ảnh của từng mẫu (hoặc chỉ ảnh bìa).
 */
export function RefreshDialog({ ids, imageTotal, onClose, onDone }: { ids: string[] | null; /** Tổng số ảnh của các mẫu đã chọn (chọn nhiều mẫu). */ imageTotal?: number; onClose: () => void; onDone: (queued: number, skipped: number) => void }) {
  const [summary, setSummary] = useState<RefreshSummary | null>(null);
  const single = ids?.length === 1 ? ids[0]! : null;
  const [pick, setPick] = useState<{ card: string; images: PickImage[]; state: Map<string, "busy" | "done"> } | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<"year" | "clean" | "custom">("year");
  const [year, setYear] = useState("");
  const [note, setNote] = useState("");
  const [again, setAgain] = useState(false);
  const [coverOnly, setCoverOnly] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!ids) return;
    api<RefreshSummary>("/board-archive/refresh/summary")
      .then((s) => {
        setSummary(s);
        setYear((y) => y || String(s.defaultYear));
      })
      .catch((err) => setError(errText(err, "Không tải được cấu hình AI")));
    return () => setError(null);
  }, [ids]);

  useEffect(() => {
    if (!single) return;
    let alive = true;
    api<{ card: { images: PickImage[]; refreshes: RefreshItem[] } }>(`/board-archive/cards/${encodeURIComponent(single)}`)
      .then(({ card }) => {
        if (!alive) return;
        const state = aiState(card.refreshes);
        setPick({ card: single, images: card.images, state });
        setChosen(new Set(card.images.filter((i) => !state.has(i.id)).map((i) => i.id)));
      })
      .catch((err) => alive && setError(errText(err, "Không tải được ảnh của mẫu")));
    return () => {
      alive = false;
      setPick(null);
      setChosen(new Set());
    };
  }, [single]);

  const images = pick && pick.card === single ? pick.images : null;
  const count = single ? chosen.size : coverOnly ? (ids?.length ?? 0) : (imageTotal ?? ids?.length ?? 0);
  const toggleImg = (id: string) =>
    setChosen((s) => {
      const x = new Set(s);
      if (x.has(id)) x.delete(id);
      else x.add(id);
      return x;
    });

  async function submit() {
    if (!ids) return;
    setPending(true);
    setError(null);
    try {
      const r = await api<{ queued: number; skipped: number }>("/board-archive/refresh", {
        body: { ids, mode, year: mode === "year" ? Number(year) : undefined, note: note.trim() || undefined, again: single ? undefined : again, scope: single ? undefined : coverOnly ? "cover" : "all", images: single ? [...chosen] : undefined },
      });
      onDone(r.queued, r.skipped);
      setNote("");
      setAgain(false);
      setCoverOnly(false);
    } catch (err) {
      setError(errText(err, "Không tạo được yêu cầu làm mới"));
    } finally {
      setPending(false);
    }
  }

  const invalid = (mode === "year" && !/^\d{4}$/.test(year)) || (mode === "custom" && !note.trim()) || (!!single && (!images || chosen.size === 0));
  return (
    <Modal open={!!ids} title={ids && ids.length > 1 ? `Làm mới ${n(ids.length)} mẫu bằng AI` : "Làm mới mẫu bằng AI"} onClose={onClose}>
      <form className="stack" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {summary && !summary.configured && (
          <div role="alert" className="alert alert-warning">Chưa cấu hình AI sửa ảnh. Admin thêm OPENAI_API_KEY vào .env của API trên máy chủ rồi khởi động lại.</div>
        )}
        {single && (
          <fieldset className="stack" style={{ gap: 8, border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <legend className="small row" style={{ gap: 10, flexWrap: "wrap", padding: 0, marginBottom: 8 }}>
              <strong>Ảnh cần làm lại</strong>
              {images && <span className="muted">Đã chọn {n(chosen.size)}/{n(images.length)}</span>}
              {images && images.length > 1 && (
                <button type="button" className="btn btn-sm" onClick={() => setChosen(chosen.size === images.length ? new Set() : new Set(images.map((i) => i.id)))}>
                  {chosen.size === images.length ? "Bỏ chọn tất cả" : "Chọn tất cả"}
                </button>
              )}
            </legend>
            {!images ? (
              <p className="small muted" role="status">Đang tải ảnh…</p>
            ) : images.length === 0 ? (
              <p className="small muted">Mẫu này không có ảnh.</p>
            ) : (
              <ul className="rf-pick" aria-label="Ảnh của mẫu">
                {images.map((img, k) => {
                  const st = pick!.state.get(img.id);
                  return (
                    <li key={img.id}>
                      <label className={chosen.has(img.id) ? "rf-pick-item on" : "rf-pick-item"}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- ảnh lưu trữ */}
                        <img src={img.thumbUrl} alt="" loading="lazy" />
                        <span className="rf-pick-meta xs">
                          <input type="checkbox" checked={chosen.has(img.id)} onChange={() => toggleImg(img.id)} aria-label={`Ảnh ${k + 1}${img.isCover ? " (ảnh bìa)" : ""}`} />
                          Ảnh {k + 1}
                          {img.isCover && <span className="chip chip-neutral">Bìa</span>}
                          {st === "busy" && <span className="chip chip-info">Đang làm</span>}
                          {st === "done" && <span className="chip chip-success">Đã có bản AI</span>}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            {images && [...chosen].some((id) => pick!.state.get(id) === "done") && <span className="hint">Ảnh “Đã có bản AI” được chọn sẽ làm thêm một bản (tốn phí lần nữa).</span>}
          </fieldset>
        )}
        <fieldset className="stack rf-modes" style={{ gap: 8 }}>
          <legend className="small"><strong>Cách làm mới</strong></legend>
          <label className="rf-mode">
            <input type="radio" name="rf-mode" checked={mode === "year"} onChange={() => setMode("year")} />
            <span><strong>Đổi năm</strong><span className="xs muted">Dịch mọi năm in trên thiết kế lên năm mới, giữ khoảng cách giữa các năm (lịch 2022-2023 → {/^\d{4}$/.test(year) ? `${year}-${Number(year) + 1}` : "năm mới"}); lịch có lưới ngày thì vẽ lại lưới theo năm mới.</span></span>
          </label>
          <label className="rf-mode">
            <input type="radio" name="rf-mode" checked={mode === "clean"} onChange={() => setMode("clean")} />
            <span><strong>Xoá ngày tháng</strong><span className="xs muted">Xoá năm, tên tháng, ngày và lưới lịch, lấp nền cho liền để thiết kế không còn cũ.</span></span>
          </label>
          <label className="rf-mode">
            <input type="radio" name="rf-mode" checked={mode === "custom"} onChange={() => setMode("custom")} />
            <span><strong>Theo yêu cầu</strong><span className="xs muted">Chỉ làm theo ghi chú bên dưới.</span></span>
          </label>
        </fieldset>
        {mode === "year" && (
          <div className="field">
            <label htmlFor="rf-year">Năm mới</label>
            <input id="rf-year" className="input" inputMode="numeric" maxLength={4} value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, ""))} style={{ maxWidth: 120 }} />
          </div>
        )}
        <div className="field">
          <label htmlFor="rf-note">{mode === "custom" ? "Yêu cầu cho AI" : "Ghi chú thêm (tuỳ chọn)"}</label>
          <textarea id="rf-note" className="input" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ví dụ: giữ nguyên chữ tên khách, nền sáng hơn một chút" />
          <span className="hint">
            {single ? "AI làm trên các ảnh đã chọn" : "Nhiều mẫu: AI làm mọi ảnh của từng mẫu (muốn chọn từng ảnh thì mở từng mẫu)"}; ảnh gốc giữ nguyên. Kết quả vào mục “Làm mới” để duyệt. Mỗi ảnh tốn phí AI.
          </span>
        </div>
        {!single && (
          <>
            <label className="small" style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
              <input type="checkbox" checked={coverOnly} onChange={(e) => setCoverOnly(e.target.checked)} style={{ flex: "none", marginTop: 3 }} />
              <span>Chỉ làm ảnh bìa ({n(ids?.length ?? 0)} ảnh). Mặc định làm tất cả {imageTotal != null ? `${n(imageTotal)} ` : ""}ảnh của các mẫu đã chọn.</span>
            </label>
            <label className="small" style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
              <input type="checkbox" checked={again} onChange={(e) => setAgain(e.target.checked)} style={{ flex: "none", marginTop: 3 }} />
              <span>Làm cả ảnh đã có bản AI (chờ duyệt / đã giữ). Mặc định bỏ qua để không tốn phí lần nữa.</span>
            </label>
          </>
        )}
        {summary?.paused && <div role="alert" className="alert alert-warning">Hàng đợi AI đang tạm dừng: {summary.paused.reason}. Yêu cầu mới vẫn vào hàng đợi, chạy khi bấm “Chạy tiếp” ở mục Làm mới.</div>}
        {summary && ids && (
          <p className="small" data-testid="rf-estimate">
            Ước tính tối đa <strong>≈ {usd(count * summary.cost.perImageUsd)}</strong> ({n(count)} ảnh × {usd(summary.cost.perImageUsd)}
            {summary.cost.measured ? `, trung bình ${n(summary.cost.images)} ảnh đã làm` : ", mức ước tính khi chưa có ảnh nào"}). Ảnh bị bỏ qua không tốn phí.
          </p>
        )}
        {error && <div role="alert" className="alert alert-danger">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose} disabled={pending}>Huỷ</button>
          <button type="submit" className="btn btn-primary" disabled={pending || invalid || !summary?.configured}>
            {pending ? "Đang gửi…" : single ? `Làm mới ${n(chosen.size)} ảnh` : `Làm mới ${ids ? n(ids.length) : ""} mẫu (${n(count)} ảnh)`}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Cặp ảnh gốc / mới để xem phóng to, chuyển qua lại bằng ← →. */
function pairOf(i: RefreshItem) {
  return [
    { src: i.sourceFull, alt: `${i.code} gốc`, caption: `${i.code} · Gốc` },
    ...(i.resultFull ? [{ src: i.resultFull, alt: `${i.code} mới`, caption: `${i.code} · Mới · ${modeText(i)}${i.width && i.height ? ` · ${i.width}×${i.height}` : ""}` }] : []),
  ];
}

const STATES = [
  { id: "pending", label: "Chờ duyệt", count: (c: RefreshSummary["counts"]) => c.pending },
  { id: "queue", label: "Đang làm", count: (c: RefreshSummary["counts"]) => c.queued + c.running },
  { id: "kept", label: "Đã giữ", count: (c: RefreshSummary["counts"]) => c.kept },
  { id: "rejected", label: "Đã bỏ", count: (c: RefreshSummary["counts"]) => c.rejected },
  { id: "failed", label: "Lỗi", count: (c: RefreshSummary["counts"]) => c.failed },
] as const;

function StatusChip({ i }: { i: RefreshItem }) {
  if (i.status === "QUEUED") return <span className="chip chip-neutral">Chờ làm</span>;
  if (i.status === "RUNNING") return <span className="chip chip-info">AI đang làm…</span>;
  if (i.status === "FAILED") return <span className="chip chip-danger">Lỗi</span>;
  if (i.kept === true) return <span className="chip chip-success">✓ Đã giữ</span>;
  if (i.kept === false) return <span className="chip chip-neutral">Đã bỏ</span>;
  return <span className="chip chip-warning">Chờ duyệt</span>;
}

/** Mục “Làm mới”: các bản AI đã làm, so sánh ảnh gốc / ảnh mới, duyệt giữ / bỏ, làm lại. */
export function RefreshView() {
  const [state, setState] = useState<string>("pending");
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [version, setVersion] = useState(0);
  const [summary, setSummary] = useState<RefreshSummary | null>(null);
  const [data, setData] = useState<{ key: string; items: RefreshItem[]; total: number; page: number; pages: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<RefreshItem | null>(null);
  const [retry, setRetry] = useState<RefreshItem | null>(null);
  const [retryNote, setRetryNote] = useState("");
  const [busy, setBusy] = useState(false);
  const preview = usePreview();
  const key = JSON.stringify({ state, q, version });

  const load = useCallback(
    async (k: string, page = 1) => {
      const p = new URLSearchParams({ page: String(page) });
      if (state) p.set("state", state);
      if (q) p.set("q", q);
      const [r, s] = await Promise.all([
        api<{ items: RefreshItem[]; total: number; page: number; pages: number }>(`/board-archive/refresh?${p}`),
        api<RefreshSummary>("/board-archive/refresh/summary"),
      ]);
      return { r: { key: k, ...r }, s };
    },
    [state, q],
  );

  useEffect(() => {
    let alive = true;
    load(key)
      .then(({ r, s }) => {
        if (!alive) return;
        setData(r);
        setSummary(s);
        setError(null);
      })
      .catch((err) => alive && setError(errText(err, "Không tải được danh sách làm mới")));
    return () => {
      alive = false;
    };
  }, [key, load]);

  // Còn bản đang làm: tự tải lại mỗi 5 giây.
  const working = summary ? summary.counts.queued + summary.counts.running : 0;
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => setVersion((v) => v + 1), 5000);
    return () => clearInterval(t);
  }, [working]);

  async function decide(ids: string[], kept: boolean) {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ updated: number }>("/board-archive/refresh/decide", { body: { ids, kept } });
      setNotice(kept ? `Đã giữ ${n(r.updated)} bản làm mới.` : `Đã bỏ ${n(r.updated)} bản.`);
      setSelected(new Set());
      setOpen(null);
      setVersion((v) => v + 1);
    } catch (err) {
      setError(errText(err, "Không cập nhật được"));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(ids: string[]) {
    setBusy(true);
    try {
      const r = await api<{ cancelled: number }>("/board-archive/refresh/cancel", { body: { ids } });
      setNotice(`Đã huỷ ${n(r.cancelled)} bản chưa làm.`);
      setSelected(new Set());
      setVersion((v) => v + 1);
    } catch (err) {
      setError(errText(err, "Không huỷ được"));
    } finally {
      setBusy(false);
    }
  }

  async function doRetry() {
    if (!retry) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/board-archive/refresh/${encodeURIComponent(retry.id)}/retry`, { body: { note: retryNote.trim() } });
      setNotice(`Đã gửi làm lại ${retry.code}.`);
      setRetry(null);
      setOpen(null);
      setVersion((v) => v + 1);
    } catch (err) {
      setError(errText(err, "Không làm lại được"));
      setRetry(null);
    } finally {
      setBusy(false);
    }
  }

  async function resume() {
    setBusy(true);
    setError(null);
    try {
      await api("/board-archive/refresh/resume", { body: {} });
      setNotice("Đã cho hàng đợi chạy tiếp.");
      setVersion((v) => v + 1);
    } catch (err) {
      setError(errText(err, "Không chạy tiếp được"));
    } finally {
      setBusy(false);
    }
  }

  async function retryFailed(ids?: string[]) {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ queued: number; skipped: number }>("/board-archive/refresh/retry-failed", { body: ids ? { ids } : {} });
      setNotice(`Đã gửi làm lại ${n(r.queued)} bản lỗi${r.skipped ? ` (bỏ qua ${n(r.skipped)} mẫu đang có bản chờ)` : ""}.`);
      setSelected(new Set());
      setVersion((v) => v + 1);
    } catch (err) {
      setError(errText(err, "Không làm lại được"));
    } finally {
      setBusy(false);
    }
  }

  async function loadMore() {
    if (!data) return;
    try {
      const { r } = await load(key, data.page + 1);
      setData((d) => (d ? { ...d, ...r, items: [...d.items, ...r.items.filter((x) => !d.items.some((y) => y.id === x.id))] } : d));
    } catch (err) {
      setError(errText(err, "Không tải thêm được"));
    }
  }

  const items = data?.items ?? [];
  const loading = !data || data.key !== key;
  const sel = items.filter((i) => selected.has(i.id));
  const done = sel.filter((i) => i.status === "DONE");
  const queued = sel.filter((i) => i.status === "QUEUED");
  const failedSel = sel.filter((i) => i.status === "FAILED");
  const allOnPage = items.length > 0 && items.every((i) => selected.has(i.id));
  const toggle = (id: string) =>
    setSelected((s) => {
      const x = new Set(s);
      if (x.has(id)) x.delete(id);
      else x.add(id);
      return x;
    });
  const openRetry = (i: RefreshItem) => {
    setRetryNote(i.note ?? "");
    setRetry(i);
  };

  return (
    <div className="stack" style={{ gap: 14 }}>
      {summary && !summary.configured && (
        <div role="alert" className="alert alert-warning">Chưa cấu hình AI sửa ảnh (OPENAI_API_KEY trên máy chủ): chưa tạo được bản làm mới.</div>
      )}
      <p className="small muted">
        Chọn mẫu trong “Kho mẫu” rồi bấm “Làm mới bằng AI”. AI sửa ảnh bìa (đổi năm, xoá ngày tháng…); bạn so sánh với ảnh gốc rồi giữ hoặc bỏ. Mỗi ảnh giữ một bản.
        {working > 0 && <strong> · Đang làm {n(working)} ảnh</strong>}
        {summary && summary.cost.images > 0 && (
          <span data-testid="rf-cost"> · Đã tốn <strong>{usd(summary.cost.totalUsd)}</strong> cho {n(summary.cost.images)} ảnh (trung bình {usd(summary.cost.perImageUsd)}/ảnh)</span>
        )}
      </p>
      {summary?.paused && (
        <div role="alert" className="alert alert-warning row" style={{ gap: 10, flexWrap: "wrap", justifyContent: "space-between" }}>
          <span style={{ overflowWrap: "anywhere" }}>Hàng đợi AI tạm dừng: {summary.paused.reason}. Sửa key / nạp tiền OpenAI xong thì bấm chạy tiếp.</span>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void resume()}>Chạy tiếp</button>
        </div>
      )}

      <div className="tabs" role="tablist" aria-label="Trạng thái làm mới">
        {STATES.map((s) => (
          <button key={s.id} type="button" role="tab" className="tab" aria-selected={state === s.id} onClick={() => { setState(s.id); setSelected(new Set()); }}>
            {s.label}
            {summary && <span className="tab-count">{n(s.count(summary.counts))}</span>}
          </button>
        ))}
      </div>

      <form className="ar-filters" role="search" onSubmit={(e) => { e.preventDefault(); setQ(qInput.trim()); setSelected(new Set()); }}>
        <input className="input" type="search" placeholder="Tìm mã hoặc tên mẫu" aria-label="Tìm bản làm mới" value={qInput} onChange={(e) => setQInput(e.target.value)} />
        <button type="submit" className="btn">Tìm</button>
      </form>

      {notice && <div role="status" className="alert alert-success">{notice}</div>}
      {error && <div role="alert" className="alert alert-danger">{error}</div>}

      {items.length > 0 && (
        <div className="ar-bulk">
          <label className="row small" style={{ gap: 6 }}>
            <input type="checkbox" checked={allOnPage} onChange={() => setSelected(allOnPage ? new Set() : new Set(items.map((i) => i.id)))} />
            Chọn tất cả đang hiện ({items.length})
          </label>
          {sel.length > 0 && <span className="small">Đã chọn {n(sel.length)}</span>}
          {done.length > 0 && (
            <>
              <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void decide(done.map((i) => i.id), true)}>Giữ {n(done.length)} bản</button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void decide(done.map((i) => i.id), false)}>Bỏ {n(done.length)} bản</button>
            </>
          )}
          {failedSel.length > 0 && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void retryFailed(failedSel.map((i) => i.id))}>Làm lại {n(failedSel.length)} bản lỗi</button>}
          {state === "failed" && failedSel.length === 0 && summary && summary.counts.failed > 0 && (
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void retryFailed()}>Làm lại tất cả {n(summary.counts.failed)} bản lỗi</button>
          )}
          {queued.length > 0 && <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => void cancel(queued.map((i) => i.id))}>Huỷ {n(queued.length)} bản chưa làm</button>}
        </div>
      )}

      {loading && !error ? (
        <p className="muted" role="status">Đang tải…</p>
      ) : items.length === 0 ? (
        <div className="card empty">
          <div className="title">Không có bản nào</div>
          <p className="muted">{state === "pending" ? "Chưa có bản nào chờ duyệt." : "Mục này đang trống."}</p>
        </div>
      ) : (
        <>
          <p className="xs muted">Hiện {n(items.length)}/{n(data!.total)} bản</p>
          <ul className="rf-grid" aria-label="Bản làm mới">
            {items.map((i) => (
              <li key={i.id} className={selected.has(i.id) ? "ar-card on" : "ar-card"}>
                <button type="button" className="rf-pair" onClick={() => setOpen(i)} aria-label={`So sánh ${i.code}`}>
                  <figure>
                    {/* eslint-disable-next-line @next/next/no-img-element -- ảnh lưu trữ */}
                    <img src={i.source} alt="" loading="lazy" />
                    <figcaption>Gốc</figcaption>
                  </figure>
                  <figure>
                    {i.result ? (
                      // eslint-disable-next-line @next/next/no-img-element -- ảnh lưu trữ
                      <img src={i.result} alt="" loading="lazy" />
                    ) : (
                      <span className="rf-empty xs muted">{i.status === "FAILED" ? "Lỗi" : "Đang chờ AI…"}</span>
                    )}
                    <figcaption>Mới</figcaption>
                  </figure>
                </button>
                <input type="checkbox" className="ar-check" aria-label={`Chọn ${i.code}`} checked={selected.has(i.id)} onChange={() => toggle(i.id)} />
                <div className="ar-meta">
                  <strong className="small row" style={{ gap: 6, flexWrap: "wrap" }}>{i.code} <StatusChip i={i} /></strong>
                  <span className="xs muted ar-name" title={i.note ?? undefined}>{modeText(i)}{i.note ? ` · ${i.note}` : ""}</span>
                  {i.error && <span className="xs" style={{ color: "var(--danger)", overflowWrap: "anywhere" }}>{i.error}</span>}
                  <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                    {i.status === "DONE" && i.kept !== true && <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void decide([i.id], true)} aria-label={`Giữ ${i.code}`}>Giữ</button>}
                    {i.status === "DONE" && i.kept !== false && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void decide([i.id], false)} aria-label={`Bỏ ${i.code}`}>Bỏ</button>}
                    {(i.status === "DONE" || i.status === "FAILED") && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => openRetry(i)} aria-label={`Làm lại ${i.code}`}>Làm lại</button>}
                    {i.status === "QUEUED" && <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => void cancel([i.id])} aria-label={`Huỷ ${i.code}`}>Huỷ</button>}
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {data!.page < data!.pages && (
            <div className="row" style={{ justifyContent: "center" }}>
              <button type="button" className="btn" onClick={() => void loadMore()}>Tải thêm</button>
            </div>
          )}
        </>
      )}

      <Modal open={!!open} title={open ? `${open.code} · ${modeText(open)}` : ""} onClose={() => setOpen(null)} wide>
        {open && (
          <div className="stack" style={{ gap: 12 }}>
            <div className="rf-compare">
              <figure>
                <button type="button" className="img-btn" title="Xem ảnh gốc" aria-label="Xem ảnh gốc" onClick={() => preview.open(pairOf(open), 0)}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- ảnh lưu trữ */}
                  <img src={open.sourceFull} alt={`${open.code} gốc`} />
                </button>
                <figcaption className="xs muted">Gốc</figcaption>
              </figure>
              <figure>
                {open.resultFull ? (
                  <button type="button" className="img-btn" title="Xem ảnh mới" aria-label="Xem ảnh mới" onClick={() => preview.open(pairOf(open), 1)}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- ảnh lưu trữ */}
                    <img src={open.resultFull} alt={`${open.code} mới`} />
                  </button>
                ) : (
                  <span className="rf-empty small muted">{open.status === "FAILED" ? open.error : "Đang chờ AI…"}</span>
                )}
                <figcaption className="xs muted">Mới{open.width && open.height ? ` · ${open.width}×${open.height}` : ""}{open.costUsd != null ? ` · ${usd(open.costUsd)}` : ""}</figcaption>
              </figure>
            </div>
            <p className="small" style={{ overflowWrap: "anywhere" }}>{open.name}{open.note ? <><br /><span className="muted">Ghi chú: {open.note}</span></> : null}</p>
            <div className="modal-actions">
              {open.resultFull && <a className="btn" href={open.resultFull} download={`${open.code}${open.year ? `-${open.year}` : ""}.png`}>Tải ảnh mới</a>}
              {(open.status === "DONE" || open.status === "FAILED") && <button type="button" className="btn" disabled={busy} onClick={() => openRetry(open)}>Làm lại</button>}
              {open.status === "DONE" && open.kept !== false && <button type="button" className="btn" disabled={busy} onClick={() => void decide([open.id], false)}>Bỏ</button>}
              {open.status === "DONE" && open.kept !== true && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void decide([open.id], true)}>Giữ</button>}
              <button type="button" className="btn" onClick={() => setOpen(null)}>Đóng</button>
            </div>
          </div>
        )}
      </Modal>

      {preview.node}

      <Modal open={!!retry} title={retry ? `Làm lại ${retry.code}` : ""} onClose={() => setRetry(null)}>
        {retry && (
          <form className="stack" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); void doRetry(); }}>
            <p className="small muted">{modeText(retry)}. AI làm lại từ ảnh gốc{retry.status === "DONE" && retry.kept === null ? "; bản hiện tại chuyển thành “Đã bỏ”" : ""}.</p>
            <div className="field">
              <label htmlFor="rf-retry-note">Ghi chú cho AI</label>
              <textarea id="rf-retry-note" className="input" rows={3} maxLength={1000} value={retryNote} onChange={(e) => setRetryNote(e.target.value)} placeholder="Ví dụ: số năm to hơn, giữ đúng font gốc" autoFocus />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setRetry(null)} disabled={busy}>Huỷ</button>
              <button type="submit" className="btn btn-primary" disabled={busy || (retry.mode === "custom" && !retryNote.trim())}>{busy ? "Đang gửi…" : "Làm lại"}</button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
