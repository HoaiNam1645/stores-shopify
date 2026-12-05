"use client";

import { useEffect, useRef, useState } from "react";

export interface PreviewImage {
  src: string;
  alt?: string;
  /** Chú thích dưới ảnh (ví dụ "Gốc", "Mới · 1360×768"). */
  caption?: string;
}

/** Điểm bấm có nằm trên phần hình thật không (ảnh object-fit: contain chiếm cả khung, hai bên là khoảng trống). */
function onPicture(img: HTMLImageElement, x: number, y: number): boolean {
  const r = img.getBoundingClientRect();
  if (!img.naturalWidth || !img.naturalHeight) return true;
  const s = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
  const w = img.naturalWidth * s;
  const h = img.naturalHeight * s;
  const left = r.left + (r.width - w) / 2;
  const top = r.top + (r.height - h) / 2;
  return x >= left && x <= left + w && y >= top && y <= top + h;
}

/**
 * Xem ảnh phóng to ngay trên trang (thay vì mở tab mới): chuyển ảnh bằng nút hoặc phím ← →, Esc / bấm nền để đóng.
 * Mở được cả khi đang trong hộp thoại khác.
 */
export function ImagePreview({ images, index, onIndex, onClose }: { images: PreviewImage[]; index: number | null; onIndex: (i: number) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const open = index !== null && images.length > 0;
  const i = open ? Math.min(Math.max(index, 0), images.length - 1) : 0;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  const many = images.length > 1;
  const go = (d: number) => onIndex((i + d + images.length) % images.length);
  const img = open ? images[i] : undefined;

  return (
    <dialog
      ref={ref}
      className="lightbox"
      aria-label="Xem ảnh"
      // Nằm trong hộp thoại khác thì sự kiện React nổi lên hộp thoại cha: chặn lại để Esc / phím mũi tên chỉ tác động phần xem ảnh.
      onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onClose(); }}
      onClick={(e) => {
        e.stopPropagation();
        // Bấm ra ngoài phần hình (kể cả khoảng trống quanh ảnh, thanh dưới) thì đóng; nút và link giữ nguyên.
        const t = e.target as HTMLElement;
        if (t.closest("button, a")) return;
        if (t instanceof HTMLImageElement && onPicture(t, e.clientX, e.clientY)) return;
        onClose();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (!many) return;
        if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
        if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
      }}
    >
      {img && (
        <>
          <div className="lightbox-stage">
            {/* eslint-disable-next-line @next/next/no-img-element -- ảnh ngoài / ảnh lưu trữ */}
            <img src={img.src} alt={img.alt ?? ""} referrerPolicy="no-referrer" />
          </div>
          {many && (
            <>
              <button type="button" className="lightbox-nav prev" aria-label="Ảnh trước" onClick={() => go(-1)}>‹</button>
              <button type="button" className="lightbox-nav next" aria-label="Ảnh sau" onClick={() => go(1)}>›</button>
            </>
          )}
          <div className="lightbox-bar">
            <span className="lightbox-caption">
              {many && <b>{i + 1}/{images.length}</b>}
              {img.caption && <span>{img.caption}</span>}
            </span>
            <a href={img.src} target="_blank" rel="noreferrer noopener">Mở tab mới ↗</a>
            <button type="button" className="lightbox-close" aria-label="Đóng xem ảnh" onClick={onClose} autoFocus>×</button>
          </div>
        </>
      )}
    </dialog>
  );
}

/** Tiện dụng: const preview = usePreview(); preview.open(images, i); render {preview.node}. */
export function usePreview() {
  const [st, setSt] = useState<{ images: PreviewImage[]; index: number } | null>(null);
  return {
    open: (images: PreviewImage[], index = 0) => setSt({ images, index }),
    node: <ImagePreview images={st?.images ?? []} index={st ? st.index : null} onIndex={(index) => setSt((x) => (x ? { ...x, index } : x))} onClose={() => setSt(null)} />,
  };
}
