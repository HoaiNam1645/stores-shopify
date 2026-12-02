"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { downloadPost, fileSize, type DesignRef, type MockupRender, type Scene } from "@/lib/mockup";
import { DesignPicker, designKey, uploadDesigns } from "./design-picker";
import { errText, Progress, SceneThumb } from "./ui";

type Format = "jpg" | "png" | "webp";
interface Job {
  key: string;
  scene: Scene;
  designs: DesignRef[];
  status: "queued" | "running" | "done" | "error";
  render?: MockupRender;
  error?: string;
}

const WIDTHS: { value: number | null; label: string }[] = [
  { value: null, label: "Gốc (theo ảnh nền)" },
  { value: 3000, label: "3000 px" },
  { value: 2000, label: "2000 px" },
  { value: 1500, label: "1500 px" },
  { value: 1000, label: "1000 px" },
];
const CONCURRENCY = 2;

/** Tạo mockup: chọn thiết kế (kho Trello / tải lên), chọn cảnh, dựng hàng loạt trên máy chủ. */
export function Studio() {
  const [designs, setDesigns] = useState<DesignRef[]>([]);
  const [scenes, setScenes] = useState<Scene[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [format, setFormat] = useState<Format>("jpg");
  const [quality, setQuality] = useState(90);
  const [width, setWidth] = useState<number | null>(null);
  const [mode, setMode] = useState<"each" | "set">("each");
  const [picker, setPicker] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancel = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    api<{ scenes: Scene[] }>("/mockups/scenes")
      .then((r) => {
        if (!alive) return;
        setScenes(r.scenes);
        const usable = r.scenes.filter((s) => s.slots.length);
        if (usable.length === 1) setChosen(new Set([usable[0]!.id]));
      })
      .catch((err) => alive && setError(errText(err, "Không tải được cảnh")));
    return () => {
      alive = false;
    };
  }, []);

  const addDesigns = (ds: DesignRef[]) =>
    setDesigns((prev) => {
      const have = new Set(prev.map(designKey));
      return [...prev, ...ds.filter((d) => !have.has(designKey(d)))];
    });

  async function upload(files: File[]) {
    if (!files.length) return;
    setUploading(`Đang tải 0/${files.length}…`);
    const r = await uploadDesigns(files, (n) => setUploading(`Đang tải ${n}/${files.length}…`));
    setUploading(null);
    if (r.errors.length) setError(r.errors.join(" · "));
    addDesigns(r.refs);
  }

  const picked = useMemo(() => (scenes ?? []).filter((s) => chosen.has(s.id)), [scenes, chosen]);
  const sets: DesignRef[][] = mode === "each" ? designs.map((d) => [d]) : designs.length ? [designs.slice(0, 10)] : [];
  const total = sets.length * picked.length;
  const maxSlots = Math.max(0, ...picked.map((s) => new Set(s.slots.map((x) => x.design)).size));

  async function run() {
    if (!total) return;
    setError(null);
    cancel.current = false;
    const queue: Job[] = [];
    for (const set of sets) for (const scene of picked) queue.push({ key: `${scene.id}|${set.map(designKey).join(",")}`, scene, designs: set, status: "queued" });
    setJobs(queue);
    setRunning(true);
    const patch = (key: string, p: Partial<Job>) => setJobs((js) => js.map((j) => (j.key === key ? { ...j, ...p } : j)));
    let next = 0;
    const worker = async () => {
      while (!cancel.current && next < queue.length) {
        const job = queue[next++]!;
        patch(job.key, { status: "running" });
        try {
          const r = await api<{ render: MockupRender }>("/mockups/renders", {
            body: { sceneId: job.scene.id, designs: job.designs.map(({ source, id }) => ({ source, id })), format, quality, width },
          });
          patch(job.key, { status: "done", render: r.render });
        } catch (err) {
          patch(job.key, { status: "error", error: errText(err, "Lỗi dựng") });
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    setRunning(false);
  }

  const done = jobs.filter((j) => j.status === "done");
  const failed = jobs.filter((j) => j.status === "error");
  const finished = done.length + failed.length;

  async function zipAll() {
    try {
      await downloadPost("/mockups/renders/zip", { ids: done.map((j) => j.render!.id) }, "mockup.zip");
    } catch (err) {
      setError(errText(err, "Không tải được ZIP"));
    }
  }

  return (
    <div className="stack" style={{ gap: 20 }}>
      {error && <div className="alert alert-danger" role="alert">{error}</div>}

      <section className="card" aria-labelledby="mk-step1">
        <div className="card-head mk-step-head">
          <h2 id="mk-step1"><span className="mk-step">1</span>Thiết kế</h2>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={() => setPicker(true)}>Chọn từ kho Trello / thư viện</button>
            <button type="button" className="btn btn-sm" onClick={() => fileInput.current?.click()} disabled={!!uploading}>Tải ảnh lên</button>
            {designs.length > 0 && <button type="button" className="btn btn-sm btn-link" onClick={() => setDesigns([])}>Bỏ hết</button>}
            <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/tiff,image/gif" multiple hidden aria-label="Ảnh thiết kế" onChange={(e) => { void upload(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
          </div>
        </div>
        {uploading && <p className="muted small" role="status">{uploading}</p>}
        {designs.length === 0 ? (
          <p className="muted">Chưa chọn thiết kế. Lấy ảnh thiết kế từ kho Trello (mẫu cũ) hoặc tải ảnh mới lên.</p>
        ) : (
          <ol className="mk-design-strip" aria-label="Thiết kế đã chọn">
            {designs.map((d, i) => (
              <li key={designKey(d)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={d.thumbUrl} alt="" />
                <span className="mk-design-cap xs">
                  {mode === "set" && <strong>Thiết kế {i + 1} · </strong>}
                  {d.code ?? d.name}
                </span>
                <button type="button" className="mk-remove" onClick={() => setDesigns((p) => p.filter((x) => designKey(x) !== designKey(d)))} aria-label={`Bỏ ${d.name}`}>×</button>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="card" aria-labelledby="mk-step2">
        <div className="card-head mk-step-head">
          <h2 id="mk-step2"><span className="mk-step">2</span>Cảnh mockup</h2>
          {scenes && scenes.some((s) => s.slots.length) && (
            <button type="button" className="btn btn-sm" onClick={() => setChosen(chosen.size === scenes.filter((s) => s.slots.length).length ? new Set() : new Set(scenes.filter((s) => s.slots.length).map((s) => s.id)))}>
              {chosen.size === scenes.filter((s) => s.slots.length).length ? "Bỏ chọn tất cả" : "Chọn tất cả"}
            </button>
          )}
        </div>
        {!scenes ? (
          <p className="muted">Đang tải…</p>
        ) : scenes.length === 0 ? (
          <p className="muted">Chưa có cảnh mockup. <Link href="/mockups?tab=scenes">Tạo cảnh</Link> từ ảnh nền trống rồi đặt vùng.</p>
        ) : (
          <div className="mk-scene-pick">
            {scenes.map((s) => (
              <button
                key={s.id}
                type="button"
                className="mk-scene-option"
                aria-pressed={chosen.has(s.id)}
                disabled={!s.slots.length}
                onClick={() =>
                  setChosen((c) => {
                    const n = new Set(c);
                    if (n.has(s.id)) n.delete(s.id);
                    else n.add(s.id);
                    return n;
                  })
                }
              >
                <SceneThumb scene={s} />
                <span className="mk-scene-cap">
                  <strong className="small">{s.name}</strong>
                  <span className="xs muted">{s.slots.length ? `${s.slots.length} vùng` : "Chưa đặt vùng"}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="mk-step3">
        <h2 id="mk-step3"><span className="mk-step">3</span>Xuất ảnh</h2>
        <div className="mk-export">
          <div className="field">
            <span className="label">Cách ghép</span>
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="toggle-chip mk-choice" aria-pressed={mode === "each"} onClick={() => setMode("each")}>Mỗi thiết kế một ảnh</button>
              <button type="button" className="toggle-chip mk-choice" aria-pressed={mode === "set"} onClick={() => setMode("set")}>Cả bộ vào một ảnh</button>
            </div>
            <span className="hint">
              {mode === "each" ? "Mọi vùng của cảnh nhận cùng một thiết kế." : `Thiết kế 1, 2, 3… vào đúng vùng “Nhận thiết kế” tương ứng (ví dụ bìa + trang tháng).${maxSlots > 1 ? ` Cảnh đã chọn cần tối đa ${maxSlots} thiết kế.` : ""}`}
            </span>
          </div>
          <div className="field">
            <label htmlFor="mk-format">Định dạng</label>
            <select id="mk-format" className="input input-sm" value={format} onChange={(e) => setFormat(e.target.value as Format)}>
              <option value="jpg">JPG</option>
              <option value="png">PNG (không mất chất lượng)</option>
              <option value="webp">WebP</option>
            </select>
          </div>
          {format !== "png" && (
            <div className="field">
              <label htmlFor="mk-quality">Chất lượng: {quality}</label>
              <input id="mk-quality" type="range" min={60} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} />
            </div>
          )}
          <div className="field">
            <label htmlFor="mk-width">Chiều rộng</label>
            <select id="mk-width" className="input input-sm" value={width ?? ""} onChange={(e) => setWidth(e.target.value ? Number(e.target.value) : null)}>
              {WIDTHS.map((w) => (
                <option key={w.label} value={w.value ?? ""}>{w.label}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="row">
          <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={!total || running}>
            {running ? `Đang tạo ${finished}/${jobs.length}…` : `Tạo ${total || ""} mockup`}
          </button>
          {running && <button type="button" className="btn" onClick={() => { cancel.current = true; }}>Dừng</button>}
          {!total && <span className="muted small">Chọn ít nhất một thiết kế và một cảnh.</span>}
        </div>
      </section>

      {jobs.length > 0 && (
        <section className="card" aria-labelledby="mk-results">
          <div className="card-head mk-step-head">
            <h2 id="mk-results">Kết quả</h2>
            <div className="row" style={{ gap: 8 }}>
              <span className="muted small">{done.length} xong{failed.length ? ` · ${failed.length} lỗi` : ""} / {jobs.length}</span>
              {done.length > 0 && <button type="button" className="btn btn-sm" onClick={() => void zipAll()} disabled={running}>Tải tất cả (.zip)</button>}
              <Link href="/mockups?tab=renders" className="btn btn-sm">Xem trong Đã tạo</Link>
            </div>
          </div>
          <Progress value={jobs.length ? finished / jobs.length : 0} label="Tiến độ tạo mockup" />
          <div className="mk-results">
            {jobs.map((j) => (
              <figure key={j.key} className={`mk-result ${j.status}`}>
                {j.render ? (
                  <a href={j.render.url} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={j.render.thumbUrl} alt={j.render.filename} />
                  </a>
                ) : (
                  <div className="mk-result-wait">{j.status === "error" ? "Lỗi" : j.status === "running" ? "Đang dựng…" : "Chờ"}</div>
                )}
                <figcaption className="xs">
                  <span className="mk-ellipsis">{j.designs.map((d) => d.code ?? d.name).join(" + ")} · {j.scene.name}</span>
                  {j.render && (
                    <span className="row" style={{ gap: 8, justifyContent: "space-between" }}>
                      <span className="muted">{j.render.width}×{j.render.height} · {fileSize(j.render.bytes)}</span>
                      <a href={j.render.downloadUrl}>Tải</a>
                    </span>
                  )}
                  {j.error && <span className="mk-err">{j.error}</span>}
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}

      <DesignPicker open={picker} onClose={() => setPicker(false)} onPick={addDesigns} />
    </div>
  );
}
