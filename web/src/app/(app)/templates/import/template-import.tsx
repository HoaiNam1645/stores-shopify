"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type DragEvent } from "react";
import { DataTable } from "@/components/data-table";
import { api, ApiError } from "@/lib/api";
import { money, priceRange } from "@/lib/listing-types";
import type { TemplateConfig } from "@/lib/template-types";
import { BRAND } from "@/lib/brand";

interface Draft {
  name: string;
  code: string;
  codeChanged: string | null;
  kind: string;
  notes: string;
  config: TemplateConfig;
  report: {
    source: string;
    mapped: string[];
    warnings: string[];
    ignored: string[];
    verify: { sourceVariants: number; generatedVariants: number; matched: number; mismatches: string[] };
    categoryName: string | null;
  };
  summary: { variantCount: number; priceMin: number | null; priceMax: number | null; groups: number; errors: number };
  variants: { key: string; sku: string; price: number; compareAtPrice: number | null; groupName: string }[];
  previewCode?: string;
}

type Result = { ok: true; id: string } | { ok: false; error: string };

const MAX_FILE = 5 * 1024 * 1024;
const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

export function TemplateImport() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Map<number, Result>>(new Map());
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function readFile(f: File) {
    if (f.size > MAX_FILE) return setError("File lớn hơn 5 MB");
    setFileName(f.name);
    setText(await f.text());
    setDrafts(null);
    setError(null);
  }

  async function analyze() {
    setBusy(true);
    setError(null);
    setResults(new Map());
    try {
      const r = await api<{ templates: Draft[] }>("/templates/import/preview", { body: { json: text } });
      // Giữ mã lúc phân tích để SKU mẫu đổi theo khi Admin sửa mã.
      setDrafts(r.templates.map((t) => ({ ...t, previewCode: t.code })));
      // Mặc định chọn template không lỗi và đối chiếu khớp.
      setSelected(new Set(r.templates.map((t, i) => (t.summary.errors === 0 && t.report.verify.mismatches.length === 0 ? i : -1)).filter((i) => i >= 0)));
    } catch (err) {
      setDrafts(null);
      setError(errText(err, "Không đọc được JSON"));
    } finally {
      setBusy(false);
    }
  }

  function edit(i: number, patch: Partial<Pick<Draft, "name" | "code" | "kind">>) {
    setDrafts((prev) => prev?.map((d, j) => (j === i ? { ...d, ...patch } : d)) ?? null);
  }

  async function create() {
    if (!drafts) return;
    setBusy(true);
    const out = new Map(results);
    for (const i of [...selected].sort((a, b) => a - b)) {
      if (out.get(i)?.ok) continue;
      const d = drafts[i]!;
      try {
        const r = await api<{ template: { id: string } }>("/templates", { body: { name: d.name, code: d.code, kind: d.kind, notes: d.notes, config: d.config } });
        out.set(i, { ok: true, id: r.template.id });
      } catch (err) {
        out.set(i, { ok: false, error: errText(err, "Không tạo được") });
      }
      setResults(new Map(out));
    }
    setBusy(false);
    const done = [...out.values()].filter((r): r is { ok: true; id: string } => r.ok);
    if (selected.size === 1 && done.length === 1) router.push(`/templates/${done[0]!.id}`);
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files[0];
    if (f) void readFile(f);
  };

  const toCreate = [...selected].filter((i) => !results.get(i)?.ok).length;

  return (
    <>
      <div className="stack" style={{ gap: 8 }}>
        <Link href="/templates" className="small">← Template</Link>
        <div className="page-head">
          <div>
            <h1>Nhập template từ JSON</h1>
            <p className="sub">
              Dán hoặc kéo thả file JSON: danh sách option và biến thể, sản phẩm Shopify (REST hoặc GraphQL), template xuất từ {BRAND}, hoặc nhiều template trong một mảng. Hệ thống tự chuyển, đối chiếu lại từng biến thể và báo chỗ cần sửa trước khi tạo.
            </p>
          </div>
        </div>
      </div>

      <section className="card" aria-labelledby="imp-in">
        <div className="card-head">
          <h2 id="imp-in">JSON</h2>
          <div className="row">
            {fileName && <span className="small muted">{fileName}</span>}
            <button type="button" className="btn btn-sm" onClick={() => fileRef.current?.click()}>Chọn file .json</button>
            <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void readFile(f); e.target.value = ""; }} />
          </div>
        </div>
        <label htmlFor="imp-json" className="sr-only">Nội dung JSON</label>
        <textarea
          id="imp-json"
          className={`input mono json-input${dragOver ? " over" : ""}`}
          rows={12}
          spellCheck={false}
          placeholder={'{\n  "options": [{ "name": "Size", "values": ["S", "M"] }],\n  "variants": [{ "options": { "Size": "S" }, "price": 19.99, "sku": "TS-S" }]\n}'}
          value={text}
          onChange={(e) => { setText(e.target.value); setFileName(null); }}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
        />
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span className="xs muted">{text ? `${text.length.toLocaleString("vi-VN")} ký tự` : "Tối đa 5 MB, 50 template mỗi lần"}</span>
          <button type="button" className="btn btn-primary" onClick={() => void analyze()} disabled={busy || !text.trim()}>{busy && !drafts ? "Đang phân tích…" : "Phân tích"}</button>
        </div>
        {error && <div role="alert" className="alert alert-danger">{error}</div>}
      </section>

      {drafts?.map((d, i) => {
        const v = d.report.verify;
        const ok = v.mismatches.length === 0 && v.matched === v.sourceVariants;
        const res = results.get(i);
        return (
          <section key={i} className="card" aria-labelledby={`imp-t-${i}`}>
            <div className="card-head">
              <label className="check">
                <input
                  type="checkbox"
                  checked={selected.has(i)}
                  disabled={busy || !!res?.ok}
                  onChange={(e) => setSelected((prev) => { const n = new Set(prev); if (e.target.checked) n.add(i); else n.delete(i); return n; })}
                  aria-label={`Tạo template ${d.name}`}
                />
                <h2 id={`imp-t-${i}`} style={{ margin: 0 }}>{d.name}</h2>
              </label>
              <div className="row" style={{ gap: 6 }}>
                <span className="chip chip-neutral">{d.report.source}</span>
                <span className="chip chip-info">{d.summary.variantCount} biến thể · {d.summary.groups} nhóm giá</span>
                <span className={`chip ${ok ? "chip-success" : "chip-danger"}`}>{ok ? `✓ Khớp ${v.matched}/${v.sourceVariants} biến thể với JSON` : `✕ Lệch ${v.mismatches.length} biến thể`}</span>
              </div>
            </div>

            {res && (
              <div role="status" className={`alert ${res.ok ? "alert-success" : "alert-danger"}`}>
                {res.ok ? <>Đã tạo. <Link href={`/templates/${res.id}`}>Mở trình sửa</Link></> : res.error}
              </div>
            )}

            <div className="grid-3">
              <div className="field">
                <label htmlFor={`imp-n-${i}`}>Tên template</label>
                <input id={`imp-n-${i}`} className="input" value={d.name} maxLength={120} disabled={!!res?.ok} onChange={(e) => edit(i, { name: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor={`imp-c-${i}`}>Mã (dùng trong SKU)</label>
                <input id={`imp-c-${i}`} className="input mono" value={d.code} maxLength={20} disabled={!!res?.ok} onChange={(e) => edit(i, { code: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "") })} />
                {d.codeChanged && <span className="hint">Mã {d.codeChanged} đã có, đổi thành {d.code}</span>}
              </div>
              <div className="field">
                <label htmlFor={`imp-k-${i}`}>Loại</label>
                <input id={`imp-k-${i}`} className="input" value={d.kind} maxLength={60} disabled={!!res?.ok} onChange={(e) => edit(i, { kind: e.target.value })} />
              </div>
            </div>

            <dl className="dl imp-dl">
              <div><dt>Giá</dt><dd>{priceRange(d.summary.priceMin, d.summary.priceMax)}</dd></div>
              <div><dt>Mẫu SKU</dt><dd className="mono small">{d.config.sku.pattern}</dd></div>
              <div><dt>Danh mục Shopify</dt><dd className="small">{d.report.categoryName ?? d.config.defaults.category?.id.split("/").pop() ?? "—"}</dd></div>
              <div><dt>Tags</dt><dd className="small">{d.config.defaults.tags.join(", ") || "—"}</dd></div>
            </dl>

            {d.report.warnings.length > 0 && (
              <div className="alert alert-warning" style={{ flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
                <strong>Cần xem lại ({d.report.warnings.length})</strong>
                <ul className="imp-list">{d.report.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
                <span className="xs">Tạo xong vẫn sửa được trong trình sửa template.</span>
              </div>
            )}
            {v.mismatches.length > 0 && (
              <div className="alert alert-danger" style={{ flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
                <strong>Biến thể lệch so với JSON</strong>
                <ul className="imp-list">{v.mismatches.slice(0, 20).map((m) => <li key={m}>{m}</li>)}</ul>
              </div>
            )}

            <div className="an-grid-2 even" style={{ alignItems: "start" }}>
              <div className="stack" style={{ gap: 6 }}>
                <h3 className="small" style={{ margin: 0 }}>Đã chuyển</h3>
                <ul className="imp-list small">{d.report.mapped.map((m) => <li key={m}>{m}</li>)}</ul>
              </div>
              <div className="stack" style={{ gap: 6 }}>
                <h3 className="small" style={{ margin: 0 }}>Bỏ qua</h3>
                {d.report.ignored.length ? <ul className="imp-list small muted">{d.report.ignored.map((m) => <li key={m}>{m}</li>)}</ul> : <p className="small muted">Không có</p>}
              </div>
            </div>

            <details>
              <summary className="small">Xem {d.variants.length} biến thể sẽ tạo (SKU với mã sản phẩm mẫu 0001)</summary>
              <div style={{ marginTop: 10 }}>
                <DataTable
                  label={`Biến thể của ${d.name}`}
                  rows={d.variants}
                  rowKey={(x) => x.key}
                  columns={[
                    { key: "k", header: "Biến thể", render: (x) => x.key },
                    { key: "g", header: "Nhóm giá", width: 150, muted: true, render: (x) => x.groupName },
                    { key: "s", header: "SKU", width: 260, render: (x) => <span className="mono">{d.previewCode && d.code && x.sku.startsWith(`${d.previewCode}-`) ? d.code + x.sku.slice(d.previewCode.length) : x.sku}</span> },
                    { key: "p", header: "Giá", width: 80, render: (x) => money(x.price) },
                    { key: "c", header: "Giá gạch", width: 90, render: (x) => money(x.compareAtPrice) },
                  ]}
                />
              </div>
            </details>
          </section>
        );
      })}

      {drafts && (
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <span className="small muted">{selected.size} / {drafts.length} template được chọn</span>
          <button type="button" className="btn btn-primary" onClick={() => void create()} disabled={busy || toCreate === 0}>
            {busy ? "Đang tạo…" : `Tạo ${toCreate} template`}
          </button>
        </div>
      )}
    </>
  );
}
