"use client";

import { useEffect, useRef, useState } from "react";
import { Modal } from "@/components/dialogs";
import { api } from "@/lib/api";
import { sendForm, type DesignRef, type MockupDesign } from "@/lib/mockup";
import { errText } from "./ui";

interface ArchiveCard {
  id: string;
  code: string;
  name: string;
  imageCount: number;
  cover: string | null;
  active?: boolean;
}
interface ArchiveImage {
  id: string;
  name: string;
  width: number | null;
  height: number | null;
  isCover: boolean;
  url: string;
  thumbUrl: string;
}

export const designKey = (d: Pick<DesignRef, "source" | "id">) => `${d.source}:${d.id}`;

export const refOfUpload = (d: MockupDesign): DesignRef => ({ source: "upload", id: d.id, name: d.name, code: null, thumbUrl: d.thumbUrl, url: d.url });

/** Tải nhiều ảnh thiết kế lên thư viện, lần lượt; báo tiến độ. */
export async function uploadDesigns(files: File[], onProgress?: (done: number) => void): Promise<{ refs: DesignRef[]; errors: string[] }> {
  const refs: DesignRef[] = [];
  const errors: string[] = [];
  for (const [i, f] of files.entries()) {
    const form = new FormData();
    form.append("file", f);
    try {
      refs.push(refOfUpload((await sendForm<{ design: MockupDesign }>("/mockups/designs", form)).design));
    } catch (err) {
      errors.push(`${f.name}: ${errText(err, "lỗi tải lên")}`);
    }
    onProgress?.(i + 1);
  }
  return { refs, errors };
}

function Tile({ item: d, selected, onToggle, badge }: { item: DesignRef; selected: boolean; onToggle: () => void; badge?: string }) {
  return (
    <button type="button" className="mk-tile" aria-pressed={selected} onClick={onToggle} title={d.name}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={d.thumbUrl} alt="" loading="lazy" />
      {badge && <span className="mk-tile-badge">{badge}</span>}
      <span className="mk-tile-check" aria-hidden="true">{selected ? "✓" : ""}</span>
      <span className="mk-tile-name">{d.code ? `${d.code} · ` : ""}{d.name}</span>
    </button>
  );
}

/** Kho Trello: tìm mẫu, mở mẫu để chọn từng ảnh. Ảnh bìa là mockup cũ nên không chọn sẵn. */
function ArchiveTab({ picked, toggle, setMany }: { picked: Map<string, DesignRef>; toggle: (d: DesignRef) => void; setMany: (ds: DesignRef[], on: boolean) => void }) {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [onlyActive, setOnlyActive] = useState(false);
  const [cards, setCards] = useState<ArchiveCard[] | null>(null);
  const [page, setPage] = useState({ page: 1, pages: 1 });
  const [open, setOpen] = useState<{ card: ArchiveCard; images: ArchiveImage[] | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<{ cards: ArchiveCard[]; page: number; pages: number }>(`/board-archive/cards?q=${encodeURIComponent(query)}&active=${onlyActive ? "1" : ""}&page=${page.page}`)
      .then((r) => {
        if (!alive) return;
        setCards((prev) => (r.page > 1 && prev ? [...prev, ...r.cards] : r.cards));
        setPage((p) => (p.pages === r.pages ? p : { ...p, pages: r.pages }));
      })
      .catch((err) => alive && setError(errText(err, "Không tải được kho Trello")));
    return () => {
      alive = false;
    };
  }, [query, onlyActive, page.page]);

  async function openCard(card: ArchiveCard) {
    setOpen({ card, images: null });
    try {
      const r = await api<{ card: { images: ArchiveImage[] } }>(`/board-archive/cards/${card.id}`);
      setOpen({ card, images: r.card.images });
    } catch (err) {
      setError(errText(err, "Không mở được mẫu"));
      setOpen(null);
    }
  }

  const refOf = (card: ArchiveCard, img: ArchiveImage): DesignRef => ({ source: "archive", id: img.id, name: img.name, code: card.code, thumbUrl: img.thumbUrl, url: img.url });

  if (open) {
    const refs = (open.images ?? []).map((i) => refOf(open.card, i));
    const designs = refs.filter((_, i) => !open.images![i]!.isCover);
    return (
      <div className="stack" style={{ gap: 12 }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <button type="button" className="btn btn-sm" onClick={() => setOpen(null)}>← Danh sách mẫu</button>
          <strong>{open.card.code}</strong>
          {designs.length > 0 && (
            <button type="button" className="btn btn-sm" onClick={() => setMany(designs, !designs.every((d) => picked.has(designKey(d))))}>
              {designs.every((d) => picked.has(designKey(d))) ? "Bỏ chọn" : "Chọn"} mọi ảnh trừ ảnh bìa
            </button>
          )}
        </div>
        {!open.images ? (
          <p className="muted">Đang tải…</p>
        ) : (
          <div className="mk-tiles">
            {refs.map((d, i) => (
              <Tile key={d.id} item={d} selected={picked.has(designKey(d))} onToggle={() => toggle(d)} badge={open.images![i]!.isCover ? "Ảnh bìa" : undefined} />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="stack" style={{ gap: 12 }}>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          setCards(null);
          setQuery(q.trim());
          setPage({ page: 1, pages: 1 });
        }}
      >
        <input className="input" style={{ flex: "1 1 200px", width: "auto" }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Mã hoặc tên mẫu, ví dụ FMP125" aria-label="Tìm mẫu Trello" />
        <button type="submit" className="btn">Tìm</button>
        <label className="row small" style={{ gap: 6 }}>
          <input
            type="checkbox"
            checked={onlyActive}
            onChange={(e) => {
              setCards(null);
              setOnlyActive(e.target.checked);
              setPage({ page: 1, pages: 1 });
            }}
          />
          Chỉ mẫu đã xác nhận
        </label>
      </form>
      {error && <div className="alert alert-danger">{error}</div>}
      {!cards ? (
        <p className="muted">Đang tải…</p>
      ) : cards.length === 0 ? (
        <p className="muted">Không có mẫu nào{query ? ` khớp “${query}”` : ". Vào List Ideas → Trello để cào kho mẫu"}.</p>
      ) : (
        <>
          <div className="mk-tiles">
            {cards.map((c) => (
              <button key={c.id} type="button" className="mk-tile" onClick={() => void openCard(c)} title={c.name}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {c.cover ? <img src={c.cover} alt="" loading="lazy" /> : <span className="mk-tile-empty" />}
                <span className="mk-tile-badge">{c.imageCount} ảnh</span>
                <span className="mk-tile-name"><strong>{c.code}</strong> · {c.name}</span>
              </button>
            ))}
          </div>
          {page.page < page.pages && (
            <button type="button" className="btn" onClick={() => setPage((p) => ({ ...p, page: p.page + 1 }))}>Tải thêm</button>
          )}
        </>
      )}
    </div>
  );
}

function UploadsTab({ picked, toggle, onUploaded }: { picked: Map<string, DesignRef>; toggle: (d: DesignRef) => void; onUploaded: (ds: DesignRef[]) => void }) {
  const [items, setItems] = useState<DesignRef[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    api<{ designs: MockupDesign[] }>("/mockups/designs")
      .then((r) => alive && setItems(r.designs.map(refOfUpload)))
      .catch((err) => alive && setError(errText(err, "Không tải được thư viện")));
    return () => {
      alive = false;
    };
  }, []);

  async function upload(files: File[]) {
    if (!files.length) return;
    setError(null);
    setBusy(`Đang tải 0/${files.length}…`);
    const r = await uploadDesigns(files, (n) => setBusy(`Đang tải ${n}/${files.length}…`));
    setBusy(null);
    if (r.errors.length) setError(r.errors.join(" · "));
    setItems((prev) => [...r.refs, ...(prev ?? [])]);
    onUploaded(r.refs);
  }

  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="row">
        <button type="button" className="btn" onClick={() => input.current?.click()} disabled={!!busy}>Tải ảnh thiết kế lên</button>
        <span className="muted small">{busy ?? "JPG, PNG, WebP, TIFF; tối đa 60 MB mỗi ảnh"}</span>
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/tiff,image/gif" multiple hidden aria-label="Chọn ảnh thiết kế" onChange={(e) => { void upload(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
      </div>
      {error && <div className="alert alert-danger">{error}</div>}
      {!items ? (
        <p className="muted">Đang tải…</p>
      ) : items.length === 0 ? (
        <p className="muted">Chưa có thiết kế nào được tải lên.</p>
      ) : (
        <div className="mk-tiles">
          {items.map((d) => (
            <Tile key={d.id} item={d} selected={picked.has(designKey(d))} onToggle={() => toggle(d)} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Chọn ảnh thiết kế từ kho Trello hoặc thư viện tải lên. */
export function DesignPicker({ open, onClose, onPick, title = "Chọn thiết kế" }: { open: boolean; onClose: () => void; onPick: (ds: DesignRef[]) => void; title?: string }) {
  const [tab, setTab] = useState<"archive" | "uploads">("archive");
  const [picked, setPicked] = useState<Map<string, DesignRef>>(new Map());

  const toggle = (d: DesignRef) =>
    setPicked((m) => {
      const n = new Map(m);
      if (n.has(designKey(d))) n.delete(designKey(d));
      else n.set(designKey(d), d);
      return n;
    });
  const setMany = (ds: DesignRef[], on: boolean) =>
    setPicked((m) => {
      const n = new Map(m);
      for (const d of ds) {
        if (on) n.set(designKey(d), d);
        else n.delete(designKey(d));
      }
      return n;
    });
  const close = () => {
    setPicked(new Map());
    onClose();
  };

  return (
    <Modal open={open} title={title} onClose={close} wide>
      <div className="tabs" role="tablist" aria-label="Nguồn thiết kế">
        <button type="button" role="tab" className="tab" aria-selected={tab === "archive"} onClick={() => setTab("archive")}>Kho Trello</button>
        <button type="button" role="tab" className="tab" aria-selected={tab === "uploads"} onClick={() => setTab("uploads")}>Đã tải lên</button>
      </div>
      <div className="mk-picker-body">
        {tab === "archive" ? <ArchiveTab picked={picked} toggle={toggle} setMany={setMany} /> : <UploadsTab picked={picked} toggle={toggle} onUploaded={(ds) => setMany(ds, true)} />}
      </div>
      <div className="modal-actions" style={{ alignItems: "center" }}>
        <span className="muted small" style={{ marginRight: "auto" }}>Đã chọn {picked.size} ảnh</span>
        <button type="button" className="btn" onClick={close}>Huỷ</button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!picked.size}
          onClick={() => {
            onPick([...picked.values()]);
            close();
          }}
        >
          Thêm {picked.size || ""} ảnh
        </button>
      </div>
    </Modal>
  );
}
