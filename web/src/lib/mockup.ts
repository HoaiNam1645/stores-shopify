"use client";

import { ApiError } from "./api";

export type Pt = [number, number];
export type Fit = "fill" | "cover" | "contain";

/** Một vùng đặt thiết kế (giống api/src/mockups/mockup-slots.ts). Toạ độ: điểm ảnh của ảnh nền. */
export interface Slot {
  id: string;
  name: string;
  /** trên-trái, trên-phải, dưới-phải, dưới-trái */
  corners: Pt[];
  grid: { cols: number; rows: number; offsets: Pt[] } | null;
  aspect: number;
  fit: Fit;
  shading: number;
  whitePoint: number | null;
  design: number;
}

export interface Scene {
  id: string;
  name: string;
  width: number;
  height: number;
  version: number;
  slots: Slot[];
  baseUrl: string;
  thumbUrl: string;
  maskUrl: string | null;
  overlayUrl: string | null;
  renders: number;
  updatedAt: string;
}

export interface DesignRef {
  source: "archive" | "upload";
  id: string;
  name: string;
  code: string | null;
  thumbUrl: string;
  url: string;
}

export interface MockupDesign {
  id: string;
  name: string;
  width: number;
  height: number;
  bytes: number;
  url: string;
  thumbUrl: string;
  createdAt: string;
  createdById: string | null;
}

export interface MockupRender {
  id: string;
  sceneId: string | null;
  sceneName: string;
  designs: { source: string; id: string; name: string; code: string | null }[];
  filename: string;
  format: "jpg" | "png" | "webp";
  width: number;
  height: number;
  bytes: number;
  ms: number;
  url: string;
  thumbUrl: string;
  downloadUrl: string;
  createdAt: string;
  createdById: string | null;
}

export const FIT_LABEL: Record<Fit, string> = { cover: "Phủ kín (cắt mép thừa)", contain: "Vừa khít (đệm trắng)", fill: "Kéo giãn cho đầy" };

// ------------------------------------------------------------------ hình học (giống render/mockup_worker.py)

type H = number[]; // ma trận 3×3 theo hàng

/** Phép chiếu phối cảnh từ hình vuông đơn vị sang 4 góc. */
export function homography(c: Pt[]): H {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = c as [Pt, Pt, Pt, Pt];
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const sx = x0 - x1 + x2 - x3;
  const sy = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1 || 1e-12;
  const g = (sx * dy2 - dx2 * sy) / den;
  const h = (dx1 * sy - sx * dy1) / den;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}

function applyH(m: H, u: number, v: number): Pt {
  const w = m[6]! * u + m[7]! * v + m[8]!;
  return [(m[0]! * u + m[1]! * v + m[2]!) / w, (m[3]! * u + m[4]! * v + m[5]!) / w];
}

function crWeights(t: number, n: number): { idx: number[]; w: number[] } {
  const x = Math.min(1, Math.max(0, t)) * n;
  const i = Math.min(n - 1, Math.max(0, Math.floor(x)));
  const s = x - i;
  const s2 = s * s;
  const s3 = s2 * s;
  const clamp = (k: number) => Math.min(n, Math.max(0, k));
  return {
    idx: [clamp(i - 1), i, clamp(i + 1), clamp(i + 2)],
    w: [0.5 * (-s + 2 * s2 - s3), 0.5 * (2 - 5 * s2 + 3 * s3), 0.5 * (s + 4 * s2 - 3 * s3), 0.5 * (-s2 + s3)],
  };
}

/** Độ lệch uốn tại (u, v): Catmull-Rom trên lưới nút, 4 góc luôn 0. */
export function displacement(grid: Slot["grid"], u: number, v: number): Pt {
  if (!grid) return [0, 0];
  const { cols, rows, offsets } = grid;
  const node = (r: number, c: number): Pt => ((r === 0 || r === rows) && (c === 0 || c === cols) ? [0, 0] : (offsets[r * (cols + 1) + c] ?? [0, 0]));
  const wu = crWeights(u, cols);
  const wv = crWeights(v, rows);
  let dx = 0;
  let dy = 0;
  for (let a = 0; a < 4; a++) {
    for (let b = 0; b < 4; b++) {
      const k = wv.w[a]! * wu.w[b]!;
      if (!k) continue;
      const [ox, oy] = node(wv.idx[a]!, wu.idx[b]!);
      dx += k * ox;
      dy += k * oy;
    }
  }
  return [dx, dy];
}

/** Điểm trên ảnh nền ứng với (u, v) của vùng. */
export function forwardFn(slot: Pick<Slot, "corners" | "grid">) {
  const m = homography(slot.corners);
  return (u: number, v: number): Pt => {
    const [x, y] = applyH(m, u, v);
    const [dx, dy] = displacement(slot.grid, u, v);
    return [x + dx, y + dy];
  };
}

/** Vị trí phối cảnh (chưa uốn) của nút lưới. */
export function gridNodeBase(slot: Pick<Slot, "corners">, cols: number, rows: number, r: number, c: number): Pt {
  return applyH(homography(slot.corners), c / cols, r / rows);
}

/** Viền vùng (đã uốn) dạng đường SVG. */
export function outlinePath(slot: Slot, steps = 48): string {
  const f = forwardFn(slot);
  const pts: Pt[] = [];
  for (let i = 0; i < steps; i++) pts.push(f(i / steps, 0));
  for (let i = 0; i < steps; i++) pts.push(f(1, i / steps));
  for (let i = 0; i < steps; i++) pts.push(f(1 - i / steps, 1));
  for (let i = 0; i < steps; i++) pts.push(f(0, 1 - i / steps));
  return `M${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join("L")}Z`;
}

/** Đường lưới bên trong (để thấy độ uốn). */
export function gridLines(slot: Slot, n: number, steps = 32): string {
  const f = forwardFn(slot);
  const parts: string[] = [];
  for (let k = 1; k < n; k++) {
    const t = k / n;
    const a: string[] = [];
    const b: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const s = i / steps;
      const [x1, y1] = f(t, s);
      const [x2, y2] = f(s, t);
      a.push(`${x1.toFixed(1)},${y1.toFixed(1)}`);
      b.push(`${x2.toFixed(1)},${y2.toFixed(1)}`);
    }
    parts.push(`M${a.join("L")}`, `M${b.join("L")}`);
  }
  return parts.join("");
}

/** Lưới tam giác cho WebGL: vị trí (ảnh nền) + uv. */
export function slotMesh(slot: Slot, n = 32): { data: Float32Array; index: Uint16Array } {
  const f = forwardFn(slot);
  const data = new Float32Array((n + 1) * (n + 1) * 4);
  let k = 0;
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const v = j / n;
      const [x, y] = f(u, v);
      data.set([x, y, u, v], k);
      k += 4;
    }
  }
  const index = new Uint16Array(n * n * 6);
  k = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      index.set([a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1], k);
      k += 6;
    }
  }
  return { data, index };
}

/** Tỉ lệ rộng/cao ước từ 4 góc (trung bình hai cạnh đối). */
export function estimateAspect(c: Pt[]): number {
  const d = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const [tl, tr, br, bl] = c as [Pt, Pt, Pt, Pt];
  const w = (d(tl, tr) + d(bl, br)) / 2;
  const h = (d(tl, bl) + d(tr, br)) / 2;
  return h > 0 ? Math.round((w / h) * 1000) / 1000 : 1;
}

/** Tỉ lệ co uv của thiết kế theo cách đặt (giống sharp cover/contain căn giữa). */
export function fitScale(fit: Fit, slotAspect: number, designAspect: number): Pt {
  if (fit === "fill" || !designAspect) return [1, 1];
  const wider = designAspect > slotAspect;
  if (fit === "cover") return wider ? [slotAspect / designAspect, 1] : [1, designAspect / slotAspect];
  return wider ? [1, designAspect / slotAspect] : [slotAspect / designAspect, 1];
}

/** Đổi số nút lưới: giữ hình dạng hiện tại bằng cách lấy mẫu độ lệch cũ tại vị trí nút mới. */
export function regrid(slot: Slot, cells: number): Slot["grid"] {
  if (cells < 2) return null;
  const offsets: Pt[] = [];
  for (let r = 0; r <= cells; r++) for (let c = 0; c <= cells; c++) offsets.push(displacement(slot.grid, c / cells, r / cells).map((x) => Math.round(x * 10) / 10) as Pt);
  return { cols: cells, rows: cells, offsets };
}

export function newSlot(index: number, W: number, H: number, aspect = 1.5): Slot {
  let w = W * 0.45;
  let h = w / aspect;
  if (h > H * 0.6) {
    h = H * 0.6;
    w = h * aspect;
  }
  const x = (W - w) / 2 + index * 24;
  const y = (H - h) / 2 + index * 24;
  const r = (n: number) => Math.round(n);
  return {
    id: `s${Date.now().toString(36)}${index}`,
    name: `Vùng ${index + 1}`,
    corners: [[r(x), r(y)], [r(x + w), r(y)], [r(x + w), r(y + h)], [r(x), r(y + h)]],
    grid: null,
    aspect: Math.round(aspect * 1000) / 1000,
    fit: "cover",
    shading: 0.6,
    whitePoint: null,
    design: 0,
  };
}

/** Điểm trắng tự động: phân vị 95 độ sáng nền trong tứ giác (giống máy chủ). */
export function autoWhite(base: ImageBitmap | null, W: number, H: number, corners: Pt[]): number {
  if (!base) return 1;
  const s = Math.min(1, 512 / Math.max(W, H));
  const w = Math.max(1, Math.round(W * s));
  const h = Math.max(1, Math.round(H * s));
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  if (!ctx) return 1;
  ctx.drawImage(base, 0, 0, w, h);
  const mask = document.createElement("canvas");
  mask.width = w;
  mask.height = h;
  const mctx = mask.getContext("2d", { willReadFrequently: true })!;
  mctx.beginPath();
  corners.forEach(([x, y], i) => (i ? mctx.lineTo(Math.round(x * s), Math.round(y * s)) : mctx.moveTo(Math.round(x * s), Math.round(y * s))));
  mctx.closePath();
  mctx.fill();
  const px = ctx.getImageData(0, 0, w, h).data;
  const m = mctx.getImageData(0, 0, w, h).data;
  const lum: number[] = [];
  for (let i = 0; i < w * h; i++) if (m[i * 4 + 3]! > 127) lum.push((0.2126 * px[i * 4]! + 0.7152 * px[i * 4 + 1]! + 0.0722 * px[i * 4 + 2]!) / 255);
  if (lum.length < 16) return 1;
  lum.sort((a, b) => a - b);
  const pos = 0.95 * (lum.length - 1);
  const lo = Math.floor(pos);
  const v = lum[lo]! + (lum[Math.min(lum.length - 1, lo + 1)]! - lum[lo]!) * (pos - lo);
  return Math.max(0.05, Math.round(v * 1000) / 1000);
}

// ------------------------------------------------------------------ ảnh

/** Tải ảnh (cùng origin, kèm cookie) thành ImageBitmap; cạnh dài tối đa maxSide. */
export async function loadBitmap(url: string | Blob, maxSide = 4096): Promise<ImageBitmap> {
  let blob: Blob;
  if (typeof url === "string") {
    const res = await fetch(url, { credentials: "same-origin" });
    if (!res.ok) throw new Error(`Không tải được ảnh (${res.status})`);
    blob = await res.blob();
  } else {
    blob = url;
  }
  const probe = await createImageBitmap(blob);
  const scale = Math.min(1, maxSide / Math.max(probe.width, probe.height));
  if (scale === 1) {
    probe.close();
    return createImageBitmap(blob, { premultiplyAlpha: "none" });
  }
  const w = Math.round(probe.width * scale);
  const h = Math.round(probe.height * scale);
  probe.close();
  return createImageBitmap(blob, { premultiplyAlpha: "none", resizeWidth: w, resizeHeight: h, resizeQuality: "high" });
}

/** Thiết kế mẫu để căn chỉnh: trang lịch có lưới ngày, viền và đường chéo. */
export function sampleDesign(aspect = 1.5): Promise<Blob> {
  const W = 1500;
  const H = Math.round(W / aspect);
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const c = cv.getContext("2d")!;
  c.fillStyle = "#fffdf7";
  c.fillRect(0, 0, W, H);
  const head = H * 0.22;
  c.fillStyle = "#3346c4";
  c.fillRect(0, 0, W, head);
  c.fillStyle = "#ffffff";
  c.font = `700 ${Math.round(head * 0.42)}px system-ui, sans-serif`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText("THÁNG 1 · 2027", W / 2, head / 2);
  const days = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
  const top = head + H * 0.03;
  const cellW = W / 7;
  const cellH = (H - top) / 6.4;
  c.font = `600 ${Math.round(cellH * 0.32)}px system-ui, sans-serif`;
  days.forEach((d, i) => {
    c.fillStyle = i === 6 ? "#b3261e" : "#3f4248";
    c.fillText(d, cellW * (i + 0.5), top + cellH * 0.3);
  });
  c.strokeStyle = "#d7d7d2";
  c.lineWidth = Math.max(1, W / 800);
  for (let n = 1; n <= 31; n++) {
    const k = n + 3; // 1/1/2027 là thứ Sáu
    const col = k % 7;
    const row = Math.floor(k / 7);
    const x = col * cellW;
    const y = top + cellH * 0.6 + row * cellH;
    c.strokeRect(x, y, cellW, cellH);
    c.fillStyle = col === 6 ? "#b3261e" : "#18181b";
    c.fillText(String(n), x + cellW / 2, y + cellH / 2);
  }
  c.strokeStyle = "rgba(179, 38, 30, 0.55)";
  c.lineWidth = Math.max(2, W / 400);
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(W, H);
  c.moveTo(W, 0);
  c.lineTo(0, H);
  c.stroke();
  c.strokeStyle = "#18181b";
  c.lineWidth = Math.max(4, W / 200);
  c.strokeRect(c.lineWidth / 2, c.lineWidth / 2, W - c.lineWidth, H - c.lineWidth);
  return new Promise((resolve) => cv.toBlob((b) => resolve(b!), "image/png"));
}

// ------------------------------------------------------------------ gọi API dạng multipart / nhị phân

async function errorOf(res: Response): Promise<ApiError> {
  let msg = `Yêu cầu thất bại (${res.status})`;
  try {
    const body = (await res.json()) as { message?: string | string[] };
    if (Array.isArray(body.message)) msg = body.message.join(". ");
    else if (body.message) msg = body.message;
  } catch {
    if (res.status === 413) msg = "File quá lớn (tối đa 60 MB)";
  }
  if (res.status >= 500 && msg.startsWith("Yêu cầu")) msg = "Máy chủ gặp lỗi. Thử lại sau.";
  return new ApiError(msg, res.status);
}

/** Gửi multipart; trả JSON hoặc Blob (ảnh). */
export async function sendForm<T>(path: string, form: FormData, opts: { method?: string; blob?: boolean } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method: opts.method ?? "POST", body: form, credentials: "same-origin" });
  } catch {
    throw new ApiError("Không kết nối được máy chủ", 0);
  }
  if (!res.ok) throw await errorOf(res);
  return (opts.blob ? res.blob() : res.json()) as Promise<T>;
}

/** POST JSON, nhận file (ZIP) và lưu về máy. */
export async function downloadPost(path: string, body: unknown, fallbackName: string) {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });
  } catch {
    throw new ApiError("Không kết nối được máy chủ", 0);
  }
  if (!res.ok) throw await errorOf(res);
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  saveBlob(await res.blob(), name);
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function fileSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
