"use client";

import { useState } from "react";
import { moveItem, newField } from "@/lib/template-ops";
import type { FieldType, PersonalizationField, TemplateConfig } from "@/lib/template-types";
import { ChipsInput, NumberInput } from "./inputs";

interface Props {
  config: TemplateConfig;
  onChange: (c: TemplateConfig) => void;
  readOnly: boolean;
}

const TYPES: { type: FieldType; label: string }[] = [
  { type: "text", label: "Chữ một dòng" },
  { type: "textarea", label: "Đoạn văn" },
  { type: "number", label: "Số" },
  { type: "date", label: "Ngày" },
  { type: "select", label: "Danh sách chọn" },
  { type: "radio", label: "Chọn một (nút)" },
  { type: "checkbox", label: "Ô tick" },
  { type: "image", label: "Upload ảnh" },
];
const typeLabel = (t: FieldType) => TYPES.find((x) => x.type === t)?.label ?? t;

export function FormTab({ config, onChange, readOnly }: Props) {
  const p = config.personalization;
  const [selectedId, setSelectedId] = useState<string | null>(p.fields[0]?.id ?? null);
  const [adding, setAdding] = useState(false);
  const selected = p.fields.find((f) => f.id === selectedId) ?? p.fields[0] ?? null;

  const setP = (patch: Partial<TemplateConfig["personalization"]>) => onChange({ ...config, personalization: { ...p, ...patch } });
  const setField = (f: PersonalizationField) => setP({ fields: p.fields.map((x) => (x.id === f.id ? f : x)) });

  return (
    <div className="stack" style={{ gap: 20 }}>
      <section className="card" style={{ padding: 20, gap: 16 }} aria-labelledby="form-title">
        <div className="card-head">
          <div>
            <h3 id="form-title">Trường khách nhập ({p.fields.length})</h3>
            <p>Dữ liệu vào đơn hàng dưới dạng line item properties; tên property là nhãn trường.</p>
          </div>
          <div className="row" style={{ gap: 16 }}>
            <label className="check small">
              <input type="checkbox" checked={p.enabled} onChange={(e) => setP({ enabled: e.target.checked })} />
              Bật form
            </label>
            <div className="row" style={{ gap: 8 }}>
              <label htmlFor="p-title" className="small muted">Tiêu đề khối</label>
              <input id="p-title" className="input input-sm" style={{ width: 180 }} value={p.title} onChange={(e) => setP({ title: e.target.value })} />
            </div>
          </div>
        </div>

      <div className="form-grid" style={{ opacity: p.enabled ? 1 : 0.55 }}>
        <section className="stack" style={{ gap: 8 }} aria-label="Danh sách trường">
          {p.fields.length === 0 && <p className="small muted">Chưa có trường nào.</p>}
          {p.fields.map((f, i) => (
            <div
              key={f.id}
              className="panel"
              style={{ padding: 10, gap: 4, borderColor: selected?.id === f.id ? "var(--accent)" : undefined, background: selected?.id === f.id ? "var(--accent-select)" : undefined }}
            >
              <div className="row" style={{ gap: 8, flexWrap: "nowrap" }}>
                <button type="button" onClick={() => setSelectedId(f.id)} style={{ all: "unset", cursor: "pointer", flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{f.label}{f.required && <span style={{ color: "var(--danger)" }}> *</span>}</div>
                  <div className="xs muted">
                    {typeLabel(f.type)}
                    {f.showWhen && ` · chỉ khi ${config.options.find((o) => o.key === f.showWhen!.optionKey)?.name ?? f.showWhen.optionKey}: ${f.showWhen.values.join(", ")}`}
                  </div>
                </button>
                {!readOnly && (
                  <>
                    <button type="button" className="icon-btn" aria-label="Lên" onClick={() => setP({ fields: moveItem(p.fields, i, -1) })} disabled={i === 0}>↑</button>
                    <button type="button" className="icon-btn" aria-label="Xuống" onClick={() => setP({ fields: moveItem(p.fields, i, 1) })} disabled={i === p.fields.length - 1}>↓</button>
                    <button type="button" className="icon-btn" aria-label={`Xoá ${f.label}`} style={{ color: "var(--danger)" }} onClick={() => setP({ fields: p.fields.filter((x) => x.id !== f.id) })}>✕</button>
                  </>
                )}
              </div>
            </div>
          ))}
          {!readOnly &&
            (adding ? (
              <div className="panel" style={{ padding: 10 }}>
                <span className="small" style={{ fontWeight: 600 }}>Loại trường</span>
                <div className="row" style={{ gap: 6 }}>
                  {TYPES.map((t) => (
                    <button
                      key={t.type}
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        const f = newField(t.type);
                        setP({ fields: [...p.fields, f] });
                        setSelectedId(f.id);
                        setAdding(false);
                      }}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <button type="button" className="btn-link small" style={{ border: 0, background: "none", cursor: "pointer", color: "var(--text-muted)", alignSelf: "flex-start" }} onClick={() => setAdding(false)}>
                  Huỷ
                </button>
              </div>
            ) : (
              <button type="button" className="btn" style={{ alignSelf: "flex-start" }} onClick={() => setAdding(true)} disabled={p.fields.length >= 30}>
                + Thêm trường
              </button>
            ))}
        </section>

        <section className="panel" aria-label="Sửa trường">
          {selected ? <FieldEditor key={selected.id} field={selected} config={config} onChange={setField} /> : <p className="muted small">Chọn hoặc thêm một trường.</p>}
        </section>

      </div>
      </section>
      <FormPreview config={config} />
    </div>
  );
}

function FieldEditor({ field: f, config, onChange }: { field: PersonalizationField; config: TemplateConfig; onChange: (f: PersonalizationField) => void }) {
  const set = (patch: Partial<PersonalizationField>) => onChange({ ...f, ...patch });
  const id = (s: string) => `f-${f.id}-${s}`;
  const condOption = config.options.find((o) => o.key === f.showWhen?.optionKey);
  return (
    <div className="stack" style={{ gap: 12 }}>
      <h2 style={{ fontSize: 15 }}>Sửa trường</h2>
      <div className="grid-2">
        <div className="field">
          <label htmlFor={id("label")}>Nhãn (tên property)</label>
          <input id={id("label")} className="input" value={f.label} onChange={(e) => set({ label: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor={id("type")}>Loại</label>
          <select id={id("type")} className="input" value={f.type} onChange={(e) => {
            const type = e.target.value as FieldType;
            set({ type, choices: (type === "select" || type === "radio") && f.choices.length < 2 ? ["Lựa chọn 1", "Lựa chọn 2"] : f.choices });
          }}>
            {TYPES.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
          </select>
        </div>
      </div>
      <label className="check">
        <input type="checkbox" checked={f.required} onChange={(e) => set({ required: e.target.checked })} />
        Bắt buộc
      </label>

      {(f.type === "text" || f.type === "textarea" || f.type === "number") && (
        <div className="field">
          <label htmlFor={id("ph")}>Gợi ý trong ô</label>
          <input id={id("ph")} className="input" value={f.placeholder} onChange={(e) => set({ placeholder: e.target.value })} />
        </div>
      )}
      {(f.type === "text" || f.type === "textarea") && (
        <div className="field">
          <label htmlFor={id("max")}>Số ký tự tối đa</label>
          <NumberInput id={id("max")} value={f.maxLength} onChange={(v) => set({ maxLength: v })} nullable step={1} min={1} placeholder="không giới hạn" className="input w-num" />
        </div>
      )}
      {f.type === "number" && (
        <div className="row">
          <div className="field"><label htmlFor={id("min")}>Nhỏ nhất</label><NumberInput id={id("min")} value={f.min} onChange={(v) => set({ min: v })} nullable step={1} className="input w-num" /></div>
          <div className="field"><label htmlFor={id("mx")}>Lớn nhất</label><NumberInput id={id("mx")} value={f.max} onChange={(v) => set({ max: v })} nullable step={1} className="input w-num" /></div>
        </div>
      )}
      {(f.type === "select" || f.type === "radio") && (
        <div className="field">
          <label htmlFor={id("ch")}>Lựa chọn</label>
          <ChipsInput id={id("ch")} values={f.choices} onChange={(choices) => set({ choices })} placeholder="Gõ rồi Enter" />
        </div>
      )}
      {f.type === "image" && (
        <div className="row" style={{ alignItems: "flex-end" }}>
          <div className="field"><label htmlFor={id("minf")}>Số ảnh tối thiểu</label><NumberInput id={id("minf")} value={f.minFiles} onChange={(v) => set({ minFiles: v ?? 0 })} step={1} min={0} className="input w-num" /></div>
          <div className="field"><label htmlFor={id("maxf")}>Tối đa</label><NumberInput id={id("maxf")} value={f.maxFiles} onChange={(v) => set({ maxFiles: v ?? 1 })} step={1} min={1} className="input w-num" /></div>
          <div className="field"><label htmlFor={id("mb")}>MB/ảnh</label><NumberInput id={id("mb")} value={f.maxFileMb} onChange={(v) => set({ maxFileMb: v ?? 10 })} step={1} min={1} className="input w-num" /></div>
          <div className="field" style={{ flex: "1 1 160px" }}>
            <label htmlFor={id("acc")}>Định dạng</label>
            <ChipsInput id={id("acc")} values={f.accept} onChange={(accept) => set({ accept })} normalize={(s) => s.toLowerCase().replace(/[^a-z0-9]/g, "")} />
          </div>
        </div>
      )}
      <div className="field">
        <label htmlFor={id("help")}>Hướng dẫn cho khách</label>
        <input id={id("help")} className="input" value={f.helpText} onChange={(e) => set({ helpText: e.target.value })} />
      </div>

      <div className="stack" style={{ gap: 8, paddingTop: 8, borderTop: "1px solid var(--divider)" }}>
        <label className="check">
          <input
            type="checkbox"
            checked={f.showWhen !== null}
            onChange={(e) => {
              const o = config.options[0]!;
              set({ showWhen: e.target.checked ? { optionKey: o.key, values: [o.values[0]!.value] } : null });
            }}
          />
          Chỉ hiện với một số biến thể
        </label>
        {f.showWhen && (
          <>
            <div className="field">
              <label htmlFor={id("cond")}>Khi option</label>
              <select id={id("cond")} className="input" value={f.showWhen.optionKey} onChange={(e) => {
                const o = config.options.find((x) => x.key === e.target.value)!;
                set({ showWhen: { optionKey: o.key, values: [o.values[0]!.value] } });
              }}>
                {config.options.map((o) => <option key={o.key} value={o.key}>{o.name}</option>)}
              </select>
            </div>
            <div className="row" style={{ gap: 6 }} role="group" aria-label="là một trong">
              {condOption?.values.map((v) => {
                const on = f.showWhen!.values.includes(v.value);
                return (
                  <button
                    key={v.value}
                    type="button"
                    className="toggle-chip"
                    aria-pressed={on}
                    onClick={() => {
                      const values = on ? f.showWhen!.values.filter((x) => x !== v.value) : [...f.showWhen!.values, v.value];
                      if (values.length) set({ showWhen: { ...f.showWhen!, values } });
                    }}
                  >
                    {v.value}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Mô phỏng block mc-personalize; chọn thử giá trị option để thấy trường nào hiện. */
function FormPreview({ config }: { config: TemplateConfig }) {
  const [picked, setPicked] = useState<Record<string, string>>({});
  const p = config.personalization;
  const valueOf = (key: string) => picked[key] ?? config.options.find((o) => o.key === key)?.values[0]?.value;
  const visible = p.fields.filter((f) => !f.showWhen || f.showWhen.values.includes(valueOf(f.showWhen.optionKey) ?? ""));
  return (
    <section className="card" style={{ padding: 20, gap: 12 }} aria-label="Xem trước form">
      <div className="card-head">
        <div>
          <h3>Xem trước trên store</h3>
          <p>Chọn thử biến thể để xem trường nào hiện.</p>
        </div>
      </div>
      <div className="stack" style={{ gap: 12, maxWidth: 560 }}>
      <div className="row" style={{ gap: 6 }}>
        {config.options.map((o) => (
          <select key={o.key} aria-label={o.name} className="input input-sm" style={{ width: "auto" }} value={valueOf(o.key)} onChange={(e) => setPicked({ ...picked, [o.key]: e.target.value })}>
            {o.values.map((v) => <option key={v.value}>{v.value}</option>)}
          </select>
        ))}
      </div>
      <div style={{ fontWeight: 600 }}>{p.title}</div>
      {visible.length === 0 && <p className="small muted">Không có trường nào hiện với biến thể này.</p>}
      {visible.map((f) => (
        <div key={f.id} className="stack" style={{ gap: 4 }}>
          {f.type !== "checkbox" && (
            <span className="small" style={{ fontWeight: 500 }}>
              {f.label}{f.required && " *"}
              {f.type === "image" && <span className="muted" style={{ fontWeight: 400 }}> ({f.minFiles === f.maxFiles ? f.maxFiles : `${f.minFiles}–${f.maxFiles}`} ảnh, tối đa {f.maxFileMb} MB)</span>}
            </span>
          )}
          {f.type === "text" && <input className="input" readOnly tabIndex={-1} placeholder={f.placeholder} aria-hidden="true" />}
          {f.type === "number" && <input className="input" readOnly tabIndex={-1} placeholder={f.placeholder} aria-hidden="true" />}
          {f.type === "date" && <input className="input" readOnly tabIndex={-1} placeholder="dd/mm/yyyy" aria-hidden="true" />}
          {f.type === "textarea" && <textarea className="input" rows={3} readOnly tabIndex={-1} placeholder={f.placeholder} aria-hidden="true" />}
          {f.type === "select" && <select className="input" tabIndex={-1} aria-hidden="true">{f.choices.map((c) => <option key={c}>{c}</option>)}</select>}
          {f.type === "radio" && (
            <div className="row" style={{ gap: 6 }} aria-hidden="true">{f.choices.map((c) => <span key={c} className="toggle-chip">{c}</span>)}</div>
          )}
          {f.type === "checkbox" && <span className="check small" aria-hidden="true"><input type="checkbox" readOnly tabIndex={-1} /> {f.label}{f.required && " *"}</span>}
          {f.type === "image" && (
            <div aria-hidden="true" style={{ height: 64, border: "1px dashed #a9a9a4", borderRadius: 6, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, color: "var(--text-muted)", background: "#fff" }}>
              Kéo ảnh vào đây ({f.accept.join(", ").toUpperCase()})
            </div>
          )}
          {f.helpText && <span className="xs muted">{f.helpText}</span>}
          {(f.type === "text" || f.type === "textarea") && f.maxLength && <span className="xs muted" style={{ textAlign: "right" }}>0/{f.maxLength}</span>}
        </div>
      ))}
      </div>
    </section>
  );
}
