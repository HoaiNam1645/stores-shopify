"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api";
import type { TemplateConfig, TemplateDetail, TemplatePreset } from "@/lib/template-types";

export function NewTemplate() {
  const router = useRouter();
  const [presets, setPresets] = useState<TemplatePreset[] | null>(null);
  const [presetId, setPresetId] = useState("shirt");
  const [form, setForm] = useState({ name: "", code: "", kind: "" });
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    api<{ presets: TemplatePreset[] }>("/templates/presets")
      .then((r) => {
        setPresets(r.presets);
        // Mẫu đang chọn sẵn: điền luôn tên, mã, loại để bấm Tạo được ngay.
        const first = r.presets.find((p) => p.id === "shirt") ?? r.presets[0];
        if (first) {
          setPresetId(first.id);
          setForm((f) => (f.name || f.code ? f : { name: first.name, code: first.code, kind: first.kind }));
        }
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được mẫu"));
  }, []);

  function pick(p: TemplatePreset) {
    setPresetId(p.id);
    if (!touched) setForm({ name: p.id === "blank" ? "" : p.name, code: p.code, kind: p.kind });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      const { config } = await api<{ config: TemplateConfig }>(`/templates/presets/${presetId}`);
      const { template } = await api<{ template: TemplateDetail }>("/templates", { body: { ...form, config } });
      router.push(`/templates/${template.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không tạo được template");
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack" style={{ gap: 24 }}>
      <div className="stack" style={{ gap: 8 }}>
        <Link href="/templates" className="small" style={{ textDecoration: "none" }}>← Template</Link>
        <h1>Tạo template</h1>
        <p className="muted">Chọn một điểm bắt đầu. Mọi thứ trong mẫu đều sửa được: tên option, số option, giá, SKU, form.</p>
      </div>

      {error && <div role="alert" className="alert alert-danger">{error}</div>}

      <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
        <legend className="label" style={{ marginBottom: 10 }}>Bắt đầu từ</legend>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 12 }}>
          {(presets ?? []).map((p) => (
            <label
              key={p.id}
              className="panel"
              style={{ cursor: "pointer", borderColor: presetId === p.id ? "var(--accent)" : undefined, background: presetId === p.id ? "var(--accent-select)" : undefined, gap: 6 }}
            >
              <span className="row" style={{ gap: 8 }}>
                <input type="radio" name="preset" checked={presetId === p.id} onChange={() => pick(p)} style={{ margin: 0 }} />
                <strong>{p.name}</strong>
              </span>
              <span className="small muted">{p.description}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <section className="card" aria-labelledby="info-title" style={{ maxWidth: 720 }}>
        <h2 id="info-title">Thông tin</h2>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="n-name">Tên template</label>
            <input id="n-name" className="input" required maxLength={120} value={form.name} onChange={(e) => { setTouched(true); setForm({ ...form, name: e.target.value }); }} placeholder="Áo thun cơ bản" />
          </div>
          <div className="field">
            <label htmlFor="n-code">Mã template</label>
            <input
              id="n-code"
              className="input mono"
              required
              value={form.code}
              onChange={(e) => { setTouched(true); setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 20) }); }}
              placeholder="TS"
            />
            <span className="hint">Ngắn, duy nhất; xuất hiện trong SKU.</span>
          </div>
        </div>
        <div className="field">
          <label htmlFor="n-kind">Loại</label>
          <input id="n-kind" className="input" maxLength={60} value={form.kind} onChange={(e) => { setTouched(true); setForm({ ...form, kind: e.target.value }); }} placeholder="Áo, Cốc, Lịch…" />
        </div>
      </section>

      <div className="row" style={{ justifyContent: "flex-end", maxWidth: 720 }}>
        <Link href="/templates" className="btn">Huỷ</Link>
        <button type="submit" className="btn btn-primary" disabled={pending || !presets}>{pending ? "Đang tạo…" : "Tạo và mở trình sửa"}</button>
      </div>
    </form>
  );
}
