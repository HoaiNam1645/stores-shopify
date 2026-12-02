"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useDeferredValue, useEffect, useMemo, useReducer, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { Modal } from "@/components/dialogs";
import { useUser } from "@/components/user-context";
import { api } from "@/lib/api";
import {
  autoWhite,
  estimateAspect,
  FIT_LABEL,
  forwardFn,
  gridLines,
  gridNodeBase,
  loadBitmap,
  newSlot,
  outlinePath,
  regrid,
  sampleDesign,
  saveBlob,
  sendForm,
  type DesignRef,
  type Fit,
  type Pt,
  type Scene,
  type Slot,
} from "@/lib/mockup";
import { DesignPicker } from "./design-picker";
import { MockupGL } from "./gl-preview";
import { errText } from "./ui";

// ------------------------------------------------------------------ lịch sử (hoàn tác / làm lại)

interface Hist {
  past: Slot[][];
  present: Slot[];
  future: Slot[][];
}
type HistAction = { type: "reset"; slots: Slot[] } | { type: "set"; slots: Slot[]; record?: boolean } | { type: "checkpoint" } | { type: "undo" } | { type: "redo" };

function histReducer(h: Hist, a: HistAction): Hist {
  switch (a.type) {
    case "reset":
      return { past: [], present: a.slots, future: [] };
    case "checkpoint":
      return { past: [...h.past, h.present].slice(-100), present: h.present, future: [] };
    case "set":
      return a.record ? { past: [...h.past, h.present].slice(-100), present: a.slots, future: [] } : { ...h, present: a.slots };
    case "undo":
      return h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1]!, future: [h.present, ...h.future] } : h;
    case "redo":
      return h.future.length ? { past: [...h.past, h.present], present: h.future[0]!, future: h.future.slice(1) } : h;
  }
}

type Handle = { kind: "corner" | "node"; i: number };
type Drag = { kind: "corner" | "node"; slot: number; i: number } | { kind: "move"; slot: number; start: Pt; orig: Slot };

interface Preview {
  key: string;
  name: string;
  blob: Blob;
  thumb: string;
  aspect: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);

async function previewOf(blob: Blob, name: string): Promise<Preview> {
  const bmp = await createImageBitmap(blob);
  const aspect = bmp.width / bmp.height;
  bmp.close();
  return { key: `${name}-${Math.random().toString(36).slice(2)}`, name, blob, thumb: URL.createObjectURL(blob), aspect };
}

/** Kính lúp khi kéo điểm: phóng ảnh nền quanh con trỏ để đặt góc chính xác. */
function Loupe({ base, W, at }: { base: ImageBitmap | null; W: number; at: Pt | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current?.getContext("2d");
    if (!c || !base || !at) return;
    const S = 168;
    const R = 20;
    const k = base.width / W;
    c.fillStyle = "#e4e4e0";
    c.fillRect(0, 0, S, S);
    c.imageSmoothingQuality = "high";
    c.drawImage(base, (at[0] - R) * k, (at[1] - R) * k, 2 * R * k, 2 * R * k, 0, 0, S, S);
    c.strokeStyle = "rgba(51, 70, 196, 0.9)";
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(S / 2 + 0.5, 0);
    c.lineTo(S / 2 + 0.5, S);
    c.moveTo(0, S / 2 + 0.5);
    c.lineTo(S, S / 2 + 0.5);
    c.stroke();
  }, [base, W, at]);
  if (!at) return null;
  return (
    <div className="mk-loupe" aria-hidden="true">
      <canvas ref={ref} width={168} height={168} />
      <span>{Math.round(at[0])}, {Math.round(at[1])}</span>
    </div>
  );
}

function NumberField({ label, value, onChange, step = 1, min, max, width = 84 }: { label: string; value: number; onChange: (n: number) => void; step?: number; min?: number; max?: number; width?: number }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      className="input input-sm"
      style={{ width, textAlign: "right" }}
      type="number"
      aria-label={label}
      step={step}
      min={min}
      max={max}
      value={text ?? String(value)}
      onFocus={() => setText(String(value))}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value !== "" && Number.isFinite(n)) onChange(n);
      }}
      onBlur={() => setText(null)}
    />
  );
}

export function SceneEditor() {
  const { id } = useParams<{ id: string }>();
  const admin = useUser().role === "ADMIN";
  const [scene, setScene] = useState<Scene | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hist, dispatch] = useReducer(histReducer, { past: [], present: [], future: [] });
  const slots = hist.present;
  const [name, setName] = useState("");
  const [saved, setSaved] = useState({ slots: "[]", name: "" });
  const [sel, setSel] = useState(0);
  const [handle, setHandle] = useState<Handle | null>(null);
  const [zoomMode, setZoomMode] = useState<"fit" | number>("fit");
  const [stageSize, setStageSize] = useState<{ w: number; h: number } | null>(null);
  const [showFrame, setShowFrame] = useState(true);
  const [showDesign, setShowDesign] = useState(true);
  const [baseBmp, setBaseBmp] = useState<ImageBitmap | null>(null);
  const [tick, setTick] = useState(0);
  const [glError, setGlError] = useState<string | null>(null);
  const [previews, setPreviews] = useState<Preview[]>([]);
  const [picker, setPicker] = useState(false);
  const [loupe, setLoupe] = useState<Pt | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [server, setServer] = useState<{ url: string; ms: string } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const glRef = useRef<MockupGL | null>(null);
  const drag = useRef<Drag | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const layerInput = useRef<HTMLInputElement>(null);
  const layerTarget = useRef<"base" | "mask" | "overlay">("base");

  const W = scene?.width ?? 1;
  const H = scene?.height ?? 1;
  const dirty = JSON.stringify(slots) !== saved.slots || name.trim() !== saved.name;
  const slot = slots[sel] ?? null;

  // ---------------------------------------------------------------- tải cảnh, ảnh thử mặc định
  useEffect(() => {
    let alive = true;
    api<{ scene: Scene }>(`/mockups/scenes/${id}`)
      .then(({ scene: s }) => {
        if (!alive) return;
        setScene(s);
        setName(s.name);
        setSaved({ slots: JSON.stringify(s.slots), name: s.name });
        dispatch({ type: "reset", slots: s.slots });
      })
      .catch((err) => alive && setLoadError(errText(err, "Không tải được cảnh")));
    void sampleDesign(1.5)
      .then((b) => previewOf(b, "Mẫu kiểm tra"))
      .then((p) => alive && setPreviews((prev) => (prev.length ? prev : [p])));
    return () => {
      alive = false;
    };
  }, [id]);

  // ---------------------------------------------------------------- WebGL
  const sceneReady = !!scene;
  useEffect(() => {
    if (!sceneReady || !canvasRef.current) return;
    try {
      glRef.current = new MockupGL(canvasRef.current);
    } catch (err) {
      queueMicrotask(() => setGlError(errText(err, "Không khởi tạo được WebGL")));
    }
    return () => {
      glRef.current?.dispose();
      glRef.current = null;
    };
  }, [sceneReady]);

  const version = scene?.version;
  useEffect(() => {
    if (!scene || !glRef.current) return;
    let alive = true;
    const gl = glRef.current;
    void (async () => {
      try {
        const [b, m, o] = await Promise.all([loadBitmap(scene.baseUrl), scene.maskUrl ? loadBitmap(scene.maskUrl) : null, scene.overlayUrl ? loadBitmap(scene.overlayUrl) : null]);
        if (!alive) return;
        gl.setBase(b, scene.width, scene.height);
        gl.setMask(m);
        gl.setOverlay(o);
        setBaseBmp(b);
        setTick((t) => t + 1);
      } catch (err) {
        if (alive) setGlError(errText(err, "Không tải được ảnh nền"));
      }
    })();
    return () => {
      alive = false;
    };
    // Chỉ tải lại khi đổi phiên bản ảnh (thay nền / mặt nạ / lớp phủ).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, sceneReady]);

  useEffect(() => {
    if (!glRef.current) return;
    let alive = true;
    void Promise.all(previews.map((p) => loadBitmap(p.blob, 2048))).then((bmps) => {
      if (!alive || !glRef.current) return;
      glRef.current.setDesigns(bmps);
      setTick((t) => t + 1);
    });
    return () => {
      alive = false;
    };
  }, [previews, sceneReady]);

  const deferred = useDeferredValue(slots);
  const whites = useMemo(() => deferred.map((s) => s.whitePoint ?? autoWhite(baseBmp, W, H, s.corners)), [deferred, baseBmp, W, H]);

  useEffect(() => {
    glRef.current?.render(slots, whites, showDesign);
  }, [slots, whites, showDesign, tick]);

  // ---------------------------------------------------------------- khung xem, thu phóng
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setStageSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [sceneReady]);

  const fitZ = stageSize ? Math.max(0.02, Math.min((stageSize.w - 48) / W, (stageSize.h - 48) / H)) : 0.2;
  const z = zoomMode === "fit" ? fitZ : zoomMode;
  const zRef = useRef(z);
  useEffect(() => {
    zRef.current = z;
  }, [z]);
  const zoomTo = useCallback((n: number) => setZoomMode(Math.min(8, Math.max(0.02, n))), []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomTo(zRef.current * (e.deltaY < 0 ? 1.12 : 1 / 1.12));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [sceneReady, zoomTo]);

  // ---------------------------------------------------------------- sửa vùng
  const update = useCallback(
    (i: number, patch: Partial<Slot>, record = true) => dispatch({ type: "set", slots: slots.map((s, k) => (k === i ? { ...s, ...patch } : s)), record }),
    [slots],
  );

  const toImg = (e: { clientX: number; clientY: number }): Pt => {
    const r = svgRef.current!.getBoundingClientRect();
    return [r1(((e.clientX - r.left) / r.width) * W), r1(((e.clientY - r.top) / r.height) * H)];
  };

  function startDrag(e: RPointerEvent, d: Drag) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    // Bấm lên khung xem: rời ô nhập đang gõ để phím mũi tên dịch điểm.
    if (isTyping(document.activeElement)) (document.activeElement as HTMLElement).blur();
    svgRef.current?.setPointerCapture(e.pointerId);
    dispatch({ type: "checkpoint" });
    drag.current = d;
    setSel(d.slot);
    if (d.kind === "move") {
      setHandle(null);
    } else {
      setHandle({ kind: d.kind, i: d.i });
      setLoupe(toImg(e));
    }
  }

  function moveTo(d: Drag, p: Pt) {
    const s = slots[d.slot];
    if (!s) return;
    if (d.kind === "corner") {
      update(d.slot, { corners: s.corners.map((c, k) => (k === d.i ? p : c)) }, false);
    } else if (d.kind === "node" && s.grid) {
      const r = Math.floor(d.i / (s.grid.cols + 1));
      const c = d.i % (s.grid.cols + 1);
      const b = gridNodeBase(s, s.grid.cols, s.grid.rows, r, c);
      update(d.slot, { grid: { ...s.grid, offsets: s.grid.offsets.map((o, k) => (k === d.i ? [r1(p[0] - b[0]), r1(p[1] - b[1])] : o)) } }, false);
    } else if (d.kind === "move") {
      const dx = p[0] - d.start[0];
      const dy = p[1] - d.start[1];
      update(d.slot, { corners: d.orig.corners.map(([x, y]) => [r1(x + dx), r1(y + dy)] as Pt) }, false);
    }
  }

  function onPointerMove(e: RPointerEvent) {
    const d = drag.current;
    if (!d) return;
    const p = toImg(e);
    moveTo(d, p);
    if (d.kind !== "move") setLoupe(p);
  }
  function endDrag() {
    drag.current = null;
    setLoupe(null);
  }

  /** Vị trí hiện tại của điểm đang chọn (để dịch bằng phím mũi tên). */
  function handlePos(s: Slot, h: Handle): Pt | null {
    if (h.kind === "corner") return s.corners[h.i] ?? null;
    if (!s.grid) return null;
    const c = h.i % (s.grid.cols + 1);
    const r = Math.floor(h.i / (s.grid.cols + 1));
    return forwardFn(s)(c / s.grid.cols, r / s.grid.rows);
  }

  const save = useCallback(async () => {
    if (!scene || !admin) return;
    setBusy("Đang lưu…");
    setNotice(null);
    try {
      const r = await api<{ scene: Scene }>(`/mockups/scenes/${scene.id}`, { method: "PATCH", body: { name: name.trim(), slots } });
      setScene(r.scene);
      setSaved({ slots: JSON.stringify(r.scene.slots), name: r.scene.name });
      dispatch({ type: "set", slots: r.scene.slots, record: false });
      setNotice({ ok: true, text: "Đã lưu cảnh." });
    } catch (err) {
      setNotice({ ok: false, text: errText(err, "Không lưu được") });
    } finally {
      setBusy(null);
    }
  }, [scene, admin, name, slots]);

  // Phím tắt: ⌘/Ctrl+Z, ⌘/Ctrl+Shift+Z, ⌘/Ctrl+S, mũi tên dịch điểm (Shift: 10 px).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (dirty) void save();
        return;
      }
      if (isTyping(e.target)) return;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? "redo" : "undo" });
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        dispatch({ type: "redo" });
      } else if (handle && slot && e.key.startsWith("Arrow")) {
        const p = handlePos(slot, handle);
        if (!p) return;
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const d: Pt = e.key === "ArrowLeft" ? [-step, 0] : e.key === "ArrowRight" ? [step, 0] : e.key === "ArrowUp" ? [0, -step] : [0, step];
        dispatch({ type: "checkpoint" });
        moveTo({ kind: handle.kind, slot: sel, i: handle.i }, [r1(p[0] + d[0]), r1(p[1] + d[1])]);
      } else if (e.key === "Escape") {
        setHandle(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // ---------------------------------------------------------------- vùng
  function addSlot() {
    const s = newSlot(slots.length, W, H, previews[0]?.aspect ?? 1.5);
    dispatch({ type: "set", slots: [...slots, s], record: true });
    setSel(slots.length);
    setHandle(null);
  }
  function duplicateSlot() {
    if (!slot) return;
    const copy: Slot = { ...structuredClone(slot), id: `s${Date.now().toString(36)}`, name: `${slot.name} (bản sao)`, corners: slot.corners.map(([x, y]) => [x + 30, y + 30] as Pt) };
    dispatch({ type: "set", slots: [...slots, copy], record: true });
    setSel(slots.length);
  }
  function removeSlot() {
    dispatch({ type: "set", slots: slots.filter((_, k) => k !== sel), record: true });
    setSel(Math.max(0, sel - 1));
    setHandle(null);
  }

  // ---------------------------------------------------------------- ảnh thử
  async function addPreviewRefs(refs: DesignRef[]) {
    setBusy("Đang tải ảnh thử…");
    try {
      const items = await Promise.all(
        refs.map(async (d) => {
          const res = await fetch(d.url, { credentials: "same-origin" });
          if (!res.ok) throw new Error(`Không tải được ${d.name}`);
          return previewOf(await res.blob(), d.code ? `${d.code} · ${d.name}` : d.name);
        }),
      );
      setPreviews((p) => [...p, ...items].slice(0, 10));
    } catch (err) {
      setNotice({ ok: false, text: errText(err, "Không tải được ảnh thử") });
    } finally {
      setBusy(null);
    }
  }
  async function addLocalPreviews(files: File[]) {
    const items = await Promise.all(files.map((f) => previewOf(f, f.name)));
    setPreviews((p) => [...p, ...items].slice(0, 10));
  }
  async function addSample() {
    const p = await previewOf(await sampleDesign(slot?.aspect ?? 1.5), "Mẫu kiểm tra");
    setPreviews((prev) => [...prev, p].slice(0, 10));
  }
  function removePreview(key: string) {
    setPreviews((p) => {
      const gone = p.find((x) => x.key === key);
      if (gone) URL.revokeObjectURL(gone.thumb);
      return p.filter((x) => x.key !== key);
    });
  }
  function movePreview(i: number, d: -1 | 1) {
    setPreviews((p) => {
      const j = i + d;
      if (j < 0 || j >= p.length) return p;
      const n = [...p];
      [n[i], n[j]] = [n[j]!, n[i]!];
      return n;
    });
  }

  // ---------------------------------------------------------------- dựng thử trên máy chủ
  async function serverPreview() {
    if (!scene || !previews.length) return;
    setBusy("Đang dựng trên máy chủ…");
    setNotice(null);
    const form = new FormData();
    previews.forEach((p, i) => form.append("file", p.blob, `thiet-ke-${i + 1}.png`));
    form.append("slots", JSON.stringify(slots));
    form.append("width", "1600");
    try {
      const res = await fetch(`/api/mockups/scenes/${scene.id}/preview`, { method: "POST", body: form, credentials: "same-origin" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string | string[] } | null;
        throw new Error(Array.isArray(body?.message) ? body.message.join(". ") : (body?.message ?? `Lỗi ${res.status}`));
      }
      if (server) URL.revokeObjectURL(server.url);
      setServer({ url: URL.createObjectURL(await res.blob()), ms: res.headers.get("x-render-ms") ?? "?" });
    } catch (err) {
      setNotice({ ok: false, text: errText(err, "Dựng thử lỗi") });
    } finally {
      setBusy(null);
    }
  }

  // ---------------------------------------------------------------- lớp ảnh (lưu ngay)
  async function uploadLayer(layer: "base" | "mask" | "overlay", file: File) {
    if (!scene) return;
    setBusy(layer === "base" ? "Đang thay ảnh nền…" : "Đang tải lớp…");
    setNotice(null);
    const form = new FormData();
    form.append("file", file);
    try {
      const r = await sendForm<{ scene: Scene }>(`/mockups/scenes/${scene.id}/layers/${layer}`, form, { method: "PUT" });
      setScene(r.scene);
      if (layer === "base") {
        dispatch({ type: "reset", slots: r.scene.slots });
        setSaved({ slots: JSON.stringify(r.scene.slots), name: saved.name });
      }
      setNotice({ ok: true, text: layer === "base" ? `Đã thay ảnh nền (${r.scene.width}×${r.scene.height} px).` : layer === "mask" ? "Đã đặt mặt nạ." : "Đã đặt lớp phủ." });
    } catch (err) {
      setNotice({ ok: false, text: errText(err, "Không tải được ảnh") });
    } finally {
      setBusy(null);
    }
  }
  async function clearLayer(layer: "mask" | "overlay") {
    if (!scene) return;
    setBusy("Đang gỡ…");
    try {
      const r = await api<{ scene: Scene }>(`/mockups/scenes/${scene.id}/layers/${layer}`, { method: "DELETE" });
      setScene(r.scene);
    } catch (err) {
      setNotice({ ok: false, text: errText(err, "Không gỡ được") });
    } finally {
      setBusy(null);
    }
  }

  // ---------------------------------------------------------------- giao diện
  if (loadError) {
    return (
      <div className="stack">
        <Link href="/mockups?tab=scenes">← Cảnh mockup</Link>
        <div className="alert alert-danger">{loadError}</div>
      </div>
    );
  }
  if (!scene) return <p className="muted">Đang tải cảnh…</p>;

  const hs = 7 / z; // nửa cạnh ô điểm góc, theo điểm ảnh của ảnh nền
  const autoW = slot ? whites[sel] : undefined;

  return (
    <div className="mk-editor">
      <div className="mk-toolbar">
        <Link href="/mockups?tab=scenes" className="btn btn-sm">← Cảnh</Link>
        <input className="input input-sm mk-title-input" value={name} onChange={(e) => setName(e.target.value)} aria-label="Tên cảnh" readOnly={!admin} />
        <span className="muted xs">{W}×{H} px</span>
        <div className="mk-tool-group" role="group" aria-label="Thu phóng">
          <button type="button" className="btn btn-sm" onClick={() => zoomTo(z / 1.25)} aria-label="Thu nhỏ">−</button>
          <button type="button" className="btn btn-sm mk-zoom" onClick={() => setZoomMode("fit")} title="Vừa khung">{Math.round(z * 100)}%</button>
          <button type="button" className="btn btn-sm" onClick={() => zoomTo(z * 1.25)} aria-label="Phóng to">+</button>
          <button type="button" className="btn btn-sm" onClick={() => zoomTo(1)}>100%</button>
        </div>
        <div className="mk-tool-group" role="group" aria-label="Hiển thị">
          <button type="button" className="toggle-chip mk-choice" aria-pressed={showFrame} onClick={() => setShowFrame((v) => !v)}>Khung</button>
          <button type="button" className="toggle-chip mk-choice" aria-pressed={showDesign} onClick={() => setShowDesign((v) => !v)}>Thiết kế</button>
        </div>
        <div className="mk-tool-group" role="group" aria-label="Hoàn tác">
          <button type="button" className="btn btn-sm" onClick={() => dispatch({ type: "undo" })} disabled={!hist.past.length} title="Hoàn tác (⌘Z)">↶</button>
          <button type="button" className="btn btn-sm" onClick={() => dispatch({ type: "redo" })} disabled={!hist.future.length} title="Làm lại (⇧⌘Z)">↷</button>
        </div>
        <span className="mk-spacer" />
        <button type="button" className="btn btn-sm" onClick={() => void serverPreview()} disabled={!!busy || !previews.length || !slots.length}>Dựng thử trên máy chủ</button>
        {admin && (
          <>
            {dirty && <span className="chip chip-warning">Chưa lưu</span>}
            <button type="button" className="btn btn-sm btn-primary" onClick={() => void save()} disabled={!dirty || !!busy || !name.trim()}>Lưu</button>
          </>
        )}
      </div>

      {(notice || busy || glError || !admin) && (
        <div className="stack" style={{ gap: 8 }}>
          {!admin && <div className="alert alert-info">Chỉ Admin lưu được thay đổi của cảnh. Bạn vẫn thử chỉnh và xem trước được.</div>}
          {glError && <div className="alert alert-danger">{glError}</div>}
          {busy && <div className="alert alert-info" role="status">{busy}</div>}
          {notice && !busy && <div className={`alert ${notice.ok ? "alert-success" : "alert-danger"}`} role="status">{notice.text}</div>}
        </div>
      )}

      <div className="mk-workspace">
        <div className="mk-stage" ref={stageRef} onPointerDown={() => setHandle(null)}>
          <div className="mk-stage-inner" style={{ width: W * z, height: H * z }}>
            <canvas ref={canvasRef} className="mk-canvas" aria-label="Xem trước mockup" />
            <svg
              ref={svgRef}
              className="mk-overlay"
              viewBox={`0 0 ${W} ${H}`}
              preserveAspectRatio="none"
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              data-testid="mk-stage-svg"
            >
              {showFrame &&
                slots.map((s, i) => (
                  <g key={s.id} className={i === sel ? "mk-slot sel" : "mk-slot"}>
                    <path d={outlinePath(s)} className="mk-outline" vectorEffect="non-scaling-stroke" onPointerDown={(e) => startDrag(e, { kind: "move", slot: i, start: toImg(e), orig: s })}>
                      <title>{s.name} — kéo để dời cả vùng</title>
                    </path>
                    {i === sel && s.grid && <path d={gridLines(s, s.grid.cols)} className="mk-gridline" vectorEffect="non-scaling-stroke" />}
                    {i === sel &&
                      s.grid &&
                      s.grid.offsets.map((_, k) => {
                        const c = k % (s.grid!.cols + 1);
                        const r = Math.floor(k / (s.grid!.cols + 1));
                        if ((r === 0 || r === s.grid!.rows) && (c === 0 || c === s.grid!.cols)) return null;
                        const [x, y] = forwardFn(s)(c / s.grid!.cols, r / s.grid!.rows);
                        const on = handle?.kind === "node" && handle.i === k;
                        return <circle key={k} cx={x} cy={y} r={hs * 0.8} className={on ? "mk-node on" : "mk-node"} vectorEffect="non-scaling-stroke" onPointerDown={(e) => startDrag(e, { kind: "node", slot: i, i: k })} data-testid={`node-${k}`} />;
                      })}
                    {i === sel &&
                      s.corners.map(([x, y], k) => {
                        const on = handle?.kind === "corner" && handle.i === k;
                        return (
                          <rect key={k} x={x - hs} y={y - hs} width={hs * 2} height={hs * 2} className={on ? "mk-corner on" : "mk-corner"} vectorEffect="non-scaling-stroke" onPointerDown={(e) => startDrag(e, { kind: "corner", slot: i, i: k })} data-testid={`corner-${k}`}>
                            <title>{["Góc trên trái", "Góc trên phải", "Góc dưới phải", "Góc dưới trái"][k]}</title>
                          </rect>
                        );
                      })}
                  </g>
                ))}
            </svg>
          </div>
          <Loupe base={baseBmp} W={W} at={loupe} />
          <p className="mk-stage-hint xs">Kéo ô vuông để đặt góc, chấm tròn để uốn, kéo trong vùng để dời. Mũi tên dịch 1 px (Shift: 10 px). ⌘/Ctrl + lăn chuột để thu phóng.</p>
        </div>

        <aside className="mk-aside">
          <section className="panel">
            <div className="panel-head">
              <h2>Vùng đặt thiết kế</h2>
              <button type="button" className="btn btn-sm" onClick={addSlot} disabled={slots.length >= 12}>+ Thêm vùng</button>
            </div>
            {slots.length === 0 ? (
              <p className="muted small">Chưa có vùng nào. Bấm “Thêm vùng” rồi kéo 4 góc khớp với tờ lịch trên ảnh nền.</p>
            ) : (
              <div className="mk-slot-list" role="listbox" aria-label="Các vùng">
                {slots.map((s, i) => (
                  <button key={s.id} type="button" role="option" aria-selected={i === sel} className="mk-slot-item" onClick={() => { setSel(i); setHandle(null); }}>
                    <span>{s.name || `Vùng ${i + 1}`}</span>
                    <span className="muted xs">Thiết kế {s.design + 1}{s.grid ? " · uốn" : ""}</span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {slot && (
            <section className="panel" aria-label="Thuộc tính vùng">
              <div className="panel-head">
                <h2>{slot.name || `Vùng ${sel + 1}`}</h2>
                <div className="row" style={{ gap: 6 }}>
                  <button type="button" className="btn btn-sm" onClick={duplicateSlot}>Nhân đôi</button>
                  <button type="button" className="btn btn-sm btn-danger" onClick={removeSlot}>Xoá</button>
                </div>
              </div>
              <div className="field">
                <label htmlFor="mk-slot-name">Tên vùng</label>
                <input id="mk-slot-name" className="input input-sm" value={slot.name} onChange={(e) => update(sel, { name: e.target.value }, false)} onBlur={() => dispatch({ type: "checkpoint" })} />
              </div>
              <div className="mk-props">
                <div className="field">
                  <label htmlFor="mk-design">Nhận thiết kế</label>
                  <select id="mk-design" className="input input-sm" value={slot.design} onChange={(e) => update(sel, { design: Number(e.target.value) })}>
                    {Array.from({ length: 10 }, (_, k) => (
                      <option key={k} value={k}>Thiết kế {k + 1}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="mk-fit">Cách đặt</label>
                  <select id="mk-fit" className="input input-sm" value={slot.fit} onChange={(e) => update(sel, { fit: e.target.value as Fit })}>
                    {(Object.keys(FIT_LABEL) as Fit[]).map((f) => (
                      <option key={f} value={f}>{FIT_LABEL[f]}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="field">
                <span className="label">Tỉ lệ vùng (rộng ÷ cao)</span>
                <div className="row" style={{ gap: 6 }}>
                  <NumberField label="Tỉ lệ vùng" value={slot.aspect} step={0.01} min={0.05} max={20} onChange={(n) => update(sel, { aspect: Math.min(20, Math.max(0.05, n)) }, false)} />
                  <button type="button" className="btn btn-sm" onClick={() => update(sel, { aspect: estimateAspect(slot.corners) })}>Ước từ khung</button>
                  {previews[slot.design] ?? previews[0] ? (
                    <button type="button" className="btn btn-sm" onClick={() => update(sel, { aspect: Math.round((previews[slot.design] ?? previews[0])!.aspect * 1000) / 1000 })}>Theo ảnh thử</button>
                  ) : null}
                </div>
                <span className="hint">Dùng khi “Phủ kín” / “Vừa khít”: thiết kế được cắt hoặc đệm về đúng tỉ lệ này.</span>
              </div>
              <div className="field">
                <label htmlFor="mk-shading">Đổ bóng theo nền: {Math.round(slot.shading * 100)}%</label>
                <input id="mk-shading" type="range" min={0} max={100} value={Math.round(slot.shading * 100)} onPointerDown={() => dispatch({ type: "checkpoint" })} onChange={(e) => update(sel, { shading: Number(e.target.value) / 100 }, false)} />
                <span className="hint">Lấy nếp gấp, bóng đổ và ánh sáng của tờ giấy trên ảnh nền phủ lên thiết kế.</span>
              </div>
              <div className="field">
                <span className="label">Điểm trắng của giấy</span>
                <label className="row small" style={{ gap: 8 }}>
                  <input type="checkbox" checked={slot.whitePoint === null} onChange={(e) => update(sel, { whitePoint: e.target.checked ? null : Math.round((autoW ?? 1) * 100) / 100 })} />
                  Tự động{slot.whitePoint === null && autoW !== undefined ? ` (${Math.round(autoW * 100)}%)` : ""}
                </label>
                {slot.whitePoint !== null && (
                  <input type="range" aria-label="Điểm trắng" min={5} max={100} value={Math.round(slot.whitePoint * 100)} onPointerDown={() => dispatch({ type: "checkpoint" })} onChange={(e) => update(sel, { whitePoint: Number(e.target.value) / 100 }, false)} />
                )}
              </div>
              <div className="field">
                <label htmlFor="mk-grid">Lưới uốn (giấy cong, gáy lò xo)</label>
                <div className="row" style={{ gap: 6 }}>
                  <select id="mk-grid" className="input input-sm" style={{ width: 140 }} value={slot.grid?.cols ?? 0} onChange={(e) => update(sel, { grid: regrid(slot, Number(e.target.value)) })}>
                    <option value={0}>Tắt (phẳng)</option>
                    {[2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>{n}×{n} ô</option>
                    ))}
                  </select>
                  {slot.grid && (
                    <button type="button" className="btn btn-sm" onClick={() => update(sel, { grid: { ...slot.grid!, offsets: slot.grid!.offsets.map(() => [0, 0] as Pt) } })}>Làm phẳng</button>
                  )}
                </div>
              </div>
              <fieldset className="mk-coords">
                <legend className="label">Toạ độ góc (px)</legend>
                {["Trên trái", "Trên phải", "Dưới phải", "Dưới trái"].map((lbl, k) => (
                  <div key={lbl} className="mk-coord-row">
                    <span className="xs muted">{lbl}</span>
                    <NumberField label={`${lbl} X`} value={slot.corners[k]![0]} step={0.5} onChange={(n) => update(sel, { corners: slot.corners.map((c, j) => (j === k ? [n, c[1]] : c)) })} />
                    <NumberField label={`${lbl} Y`} value={slot.corners[k]![1]} step={0.5} onChange={(n) => update(sel, { corners: slot.corners.map((c, j) => (j === k ? [c[0], n] : c)) })} />
                  </div>
                ))}
              </fieldset>
            </section>
          )}

          <section className="panel">
            <div className="panel-head">
              <h2>Ảnh thử</h2>
              <span className="muted xs">Chỉ để xem trước</span>
            </div>
            {previews.length > 0 && (
              <ol className="mk-previews">
                {previews.map((p, i) => (
                  <li key={p.key}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.thumb} alt="" />
                    <span className="mk-preview-name">
                      <strong className="xs">Thiết kế {i + 1}</strong>
                      <span className="xs muted">{p.name}</span>
                    </span>
                    <button type="button" className="icon-btn" onClick={() => movePreview(i, -1)} disabled={i === 0} aria-label={`Đưa ${p.name} lên`}>↑</button>
                    <button type="button" className="icon-btn" onClick={() => removePreview(p.key)} aria-label={`Bỏ ${p.name}`}>×</button>
                  </li>
                ))}
              </ol>
            )}
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn btn-sm" onClick={() => setPicker(true)}>Từ thư viện</button>
              <button type="button" className="btn btn-sm" onClick={() => fileInput.current?.click()}>Từ máy</button>
              <button type="button" className="btn btn-sm" onClick={() => void addSample()}>Mẫu kiểm tra</button>
              <input ref={fileInput} type="file" accept="image/*" multiple hidden aria-label="Ảnh thử từ máy" onChange={(e) => { void addLocalPreviews(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
            </div>
          </section>

          {admin && (
            <section className="panel">
              <h2>Lớp ảnh</h2>
              <p className="muted xs">Lưu ngay khi tải lên. Ảnh lớp được đưa về đúng cỡ ảnh nền.</p>
              {(
                [
                  ["base", "Ảnh nền trống", "Cảnh chưa có thiết kế. Thay ảnh khác cỡ thì toạ độ vùng co giãn theo.", scene.baseUrl],
                  ["mask", "Mặt nạ", "Trắng = hiện thiết kế; đen hoặc trong suốt = che (ví dụ ngón tay, kẹp đè lên tờ lịch).", scene.maskUrl],
                  ["overlay", "Lớp phủ", "PNG trong suốt nằm trên thiết kế: lò xo, móc treo, bóng loá.", scene.overlayUrl],
                ] as const
              ).map(([layer, label, hint, url]) => (
                <div key={layer} className="mk-layer">
                  <div>
                    <strong className="small">{label}</strong>
                    <p className="xs muted">{hint}</p>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    {url && (
                      <a className="btn btn-sm" href={url} target="_blank" rel="noreferrer">Xem</a>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={!!busy || (layer === "base" && dirty)}
                      title={layer === "base" && dirty ? "Lưu thay đổi trước khi thay ảnh nền" : undefined}
                      onClick={() => {
                        layerTarget.current = layer;
                        layerInput.current?.click();
                      }}
                    >
                      {url ? "Thay" : "Tải lên"}
                    </button>
                    {url && layer !== "base" && (
                      <button type="button" className="btn btn-sm btn-danger" disabled={!!busy} onClick={() => void clearLayer(layer)}>Gỡ</button>
                    )}
                  </div>
                </div>
              ))}
              <input ref={layerInput} type="file" accept="image/png,image/jpeg,image/webp,image/tiff" hidden aria-label="Ảnh lớp" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadLayer(layerTarget.current, f); e.target.value = ""; }} />
            </section>
          )}
        </aside>
      </div>

      <DesignPicker open={picker} onClose={() => setPicker(false)} onPick={(ds) => void addPreviewRefs(ds)} title="Chọn ảnh thử" />
      <Modal open={!!server} title="Bản dựng trên máy chủ" onClose={() => { if (server) URL.revokeObjectURL(server.url); setServer(null); }} wide>
        {server && (
          <div className="stack" style={{ gap: 12 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={server.url} alt="Ảnh dựng thử" className="mk-server-img" />
            <p className="muted small">Python + OpenCV dựng trong {server.ms} ms (ảnh rộng 1600 px). Đây là đúng kết quả khi tạo mockup thật với các vùng đang sửa.</p>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => void fetch(server.url).then((r) => r.blob()).then((b) => saveBlob(b, "dung-thu.jpg"))}>Tải ảnh</button>
              <button type="button" className="btn btn-primary" onClick={() => { URL.revokeObjectURL(server.url); setServer(null); }}>Đóng</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
