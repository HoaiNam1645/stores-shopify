"use client";

import { useRef, useState, type DragEvent } from "react";
import { ApiError } from "@/lib/api";
import type { ListingImage, Preview, UploadInfo } from "@/lib/listing-types";

export type ImageItem = ListingImage & { upload: UploadInfo };

interface Uploading {
  id: string;
  name: string;
  progress: number;
  error: string | null;
}

const ACCEPT = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const MAX_BYTES = 20 * 1024 * 1024;

/** Tải một file lên /api/uploads, báo tiến độ (fetch chưa có tiến độ tải lên nên dùng XHR). */
export function uploadFile(file: File, onProgress: (p: number) => void): Promise<UploadInfo> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/uploads");
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      let body: { upload?: UploadInfo; message?: string | string[] } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* để trống */
      }
      if (xhr.status === 201 && body.upload) return resolve(body.upload);
      const m = Array.isArray(body.message) ? body.message.join(". ") : body.message;
      reject(new ApiError(m || `Tải ảnh thất bại (${xhr.status})`, xhr.status));
    };
    xhr.onerror = () => reject(new ApiError("Không kết nối được máy chủ", 0));
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
}

export function ImagesSection({
  images,
  onChange,
  options,
  disabled,
  onBusyChange,
}: {
  images: ImageItem[];
  onChange: (next: ImageItem[] | ((prev: ImageItem[]) => ImageItem[])) => void;
  options: Preview["options"];
  disabled?: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const [uploading, setUploading] = useState<Uploading[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function addFiles(list: FileList | File[]) {
    const files = Array.from(list);
    const jobs = files.map((f) => ({ file: f, job: { id: `${Date.now()}-${Math.random()}`, name: f.name, progress: 0, error: null as string | null } }));
    for (const { file, job } of jobs) {
      if (!ACCEPT.includes(file.type)) job.error = "Chỉ nhận JPG, PNG, WebP, GIF";
      else if (file.size > MAX_BYTES) job.error = "Lớn hơn 20 MB (giới hạn của Shopify)";
    }
    setUploading((prev) => [...prev, ...jobs.map((j) => j.job)]);
    const run = jobs.filter((j) => !j.job.error);
    if (!run.length) return;
    onBusyChange(true);
    let left = run.length;
    for (const { file, job } of run) {
      uploadFile(file, (p) => setUploading((prev) => prev.map((u) => (u.id === job.id ? { ...u, progress: p } : u))))
        .then((upload) => {
          onChange((prev) => [...prev, { uploadId: upload.id, upload, alt: "", optionKey: null, optionValue: null }]);
          setUploading((prev) => prev.filter((u) => u.id !== job.id));
        })
        .catch((err: unknown) => setUploading((prev) => prev.map((u) => (u.id === job.id ? { ...u, error: err instanceof ApiError ? err.message : "Tải ảnh thất bại" } : u))))
        .finally(() => {
          left -= 1;
          if (left === 0) onBusyChange(false);
        });
    }
  }

  function move(from: number, to: number) {
    if (to < 0 || to >= images.length || from === to) return;
    const next = [...images];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    onChange(next);
  }

  function assign(index: number, value: string) {
    const [optionKey, optionValue] = value ? value.split("\u0000") : [null, null];
    onChange(images.map((img, i) => (i === index ? { ...img, optionKey: optionKey ?? null, optionValue: optionValue ?? null } : img)));
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (disabled) return;
    if (dragIndex === null && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  };

  const assignable = options.filter((o) => o.values.some((v) => !v.excluded));

  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="img-grid" onDragOver={(e) => { e.preventDefault(); if (dragIndex === null) setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={onDrop}>
        {images.map((img, i) => (
          <figure
            key={img.uploadId + i}
            className={`img-tile${dragIndex === i ? " dragging" : ""}`}
            draggable={!disabled}
            onDragStart={() => setDragIndex(i)}
            onDragEnd={() => setDragIndex(null)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (dragIndex !== null) move(dragIndex, i);
              setDragIndex(null);
            }}
          >
            <div className="img-thumb">
              {/* eslint-disable-next-line @next/next/no-img-element -- ảnh riêng tư qua API, không qua Image Optimization */}
              <img src={img.upload.url} alt={`Ảnh ${i + 1}: ${img.upload.filename}`} />
              <span className="img-pos">{i === 0 ? "1 · chính" : i + 1}</span>
            </div>
            <figcaption className="stack" style={{ gap: 6 }}>
              <span className="xs muted img-name" title={img.upload.filename}>{img.upload.filename}{img.upload.width ? ` · ${img.upload.width}×${img.upload.height}` : ""}</span>
              <label className="sr-only" htmlFor={`img-as-${i}`}>Gán ảnh {i + 1} cho</label>
              <select
                id={`img-as-${i}`}
                className="input input-sm"
                value={img.optionKey && img.optionValue !== null ? `${img.optionKey}\u0000${img.optionValue}` : ""}
                onChange={(e) => assign(i, e.target.value)}
                disabled={disabled}
              >
                <option value="">Mọi biến thể</option>
                {assignable.map((o) => (
                  <optgroup key={o.key} label={o.name}>
                    {o.values.filter((v) => !v.excluded || (img.optionKey === o.key && img.optionValue === v.value)).map((v) => (
                      <option key={v.value} value={`${o.key}\u0000${v.value}`}>{`${o.name}: ${v.value}`}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <div className="row" style={{ gap: 4, flexWrap: "nowrap" }}>
                <button type="button" className="icon-btn" aria-label={`Đưa ảnh ${i + 1} lên trước`} onClick={() => move(i, i - 1)} disabled={disabled || i === 0}>←</button>
                <button type="button" className="icon-btn" aria-label={`Đưa ảnh ${i + 1} ra sau`} onClick={() => move(i, i + 1)} disabled={disabled || i === images.length - 1}>→</button>
                <button type="button" className="btn btn-sm" style={{ marginLeft: "auto" }} onClick={() => onChange(images.filter((_, j) => j !== i))} disabled={disabled}>Bỏ</button>
              </div>
            </figcaption>
          </figure>
        ))}
        {uploading.map((u) => (
          <div key={u.id} className={`img-tile upload-tile${u.error ? " failed" : ""}`} role="status">
            <div className="img-thumb placeholder">
              {u.error ? <span className="xs" style={{ color: "var(--danger)", padding: 8, textAlign: "center" }}>{u.error}</span> : <span className="small">Đang tải {u.progress}%</span>}
            </div>
            <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
              <span className="xs muted img-name" title={u.name}>{u.name}</span>
              {u.error && <button type="button" className="btn btn-sm" onClick={() => setUploading((prev) => prev.filter((x) => x.id !== u.id))}>Đóng</button>}
            </div>
          </div>
        ))}
        <button type="button" className={`img-drop${dragOver ? " over" : ""}`} onClick={() => inputRef.current?.click()} disabled={disabled}>
          <svg width="22" height="22" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 13V4M6 8l4-4 4 4M4 15h12" /></svg>
          <span>Kéo thả hoặc chọn ảnh</span>
          <span className="xs muted">JPG, PNG, WebP, GIF · ≤ 20 MB</span>
        </button>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT.join(",")}
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
    </div>
  );
}
