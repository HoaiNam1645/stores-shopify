"use client";

import { useState, type KeyboardEvent } from "react";
import type { Match, TemplateConfig } from "@/lib/template-types";

/** Ô số: rỗng = null (khi cho phép), luôn trả về số đã làm tròn theo step. */
export function NumberInput({
  value,
  onChange,
  nullable = false,
  step = 0.01,
  min,
  placeholder,
  label,
  className = "input input-sm w-num",
  id,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  nullable?: boolean;
  step?: number;
  min?: number;
  placeholder?: string;
  label?: string;
  className?: string;
  id?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (value === null ? "" : String(value));
  return (
    <input
      id={id}
      aria-label={label}
      className={className}
      type="number"
      inputMode="decimal"
      step={step}
      min={min}
      placeholder={placeholder}
      value={shown}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (raw === "") {
          if (nullable) onChange(null);
          return;
        }
        const n = Number(raw);
        if (Number.isFinite(n)) onChange(step >= 1 ? Math.round(n) : Math.round(n * 100) / 100);
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

/** Danh sách chữ nhập bằng Enter hoặc dấu phẩy; dán nhiều dòng cũng được. */
export function ChipsInput({
  values,
  onChange,
  placeholder,
  id,
  mono = false,
  normalize = (s: string) => s,
}: {
  values: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
  id?: string;
  mono?: boolean;
  normalize?: (s: string) => string;
}) {
  const [draft, setDraft] = useState("");
  function add(raw: string) {
    const items = raw
      .split(/[,\n]/)
      .map((s) => normalize(s.trim()))
      .filter(Boolean);
    const next = [...values];
    for (const i of items) if (!next.includes(i)) next.push(i);
    if (next.length !== values.length) onChange(next);
    setDraft("");
  }
  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      if (draft.trim()) add(draft);
    } else if (e.key === "Backspace" && !draft && values.length) {
      onChange(values.slice(0, -1));
    }
  }
  return (
    <div
      style={{ display: "flex", flexWrap: "wrap", gap: 6, padding: 6, border: "1px solid var(--border-input)", borderRadius: 8, background: "var(--surface)", minHeight: 40, alignItems: "center" }}
    >
      {values.map((v) => (
        <span key={v} className="chip chip-neutral" style={{ height: 26, gap: 6, fontWeight: 500, fontFamily: mono ? "var(--mono)" : undefined }}>
          {v}
          <button type="button" aria-label={`Bỏ ${v}`} onClick={() => onChange(values.filter((x) => x !== v))} style={{ border: 0, background: "none", cursor: "pointer", padding: 0, color: "var(--text-muted)" }}>
            ✕
          </button>
        </span>
      ))}
      <input
        id={id}
        value={draft}
        placeholder={values.length ? "" : placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKey}
        onBlur={() => draft.trim() && add(draft)}
        onPaste={(e) => {
          const text = e.clipboardData.getData("text");
          if (/[,\n]/.test(text)) {
            e.preventDefault();
            add(text);
          }
        }}
        style={{ flex: "1 1 120px", border: 0, outline: 0, font: "inherit", fontSize: 14, minWidth: 80, background: "transparent" }}
      />
    </div>
  );
}

/** Chọn tập con giá trị cho từng option. Không chọn gì = mọi giá trị. */
export function MatchEditor({
  config,
  match,
  onChange,
  disabled = false,
}: {
  config: TemplateConfig;
  match: Match;
  onChange: (m: Match) => void;
  disabled?: boolean;
}) {
  return (
    <div className="stack" style={{ gap: 10 }}>
      {config.options.map((o) => {
        const selected = match[o.key] ?? [];
        const all = selected.length === 0;
        const toggle = (value: string) => {
          const next = selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value];
          const ordered = o.values.map((v) => v.value).filter((v) => next.includes(v));
          const m = { ...match };
          if (ordered.length === 0 || ordered.length === o.values.length) delete m[o.key];
          else m[o.key] = ordered;
          onChange(m);
        };
        return (
          <div key={o.key} className="stack" style={{ gap: 6 }}>
            <div className="row" style={{ gap: 8 }}>
              <span className="small" style={{ fontWeight: 600 }}>{o.name}</span>
              <span className="xs muted">{all ? "tất cả giá trị" : `${selected.length}/${o.values.length} giá trị`}</span>
              {!all && !disabled && (
                <button type="button" className="btn-link xs" onClick={() => { const m = { ...match }; delete m[o.key]; onChange(m); }} style={{ border: 0, background: "none", cursor: "pointer", color: "var(--accent)" }}>
                  Chọn tất cả
                </button>
              )}
            </div>
            <div className="row" style={{ gap: 6 }}>
              {o.values.map((v) => (
                <button
                  key={v.value}
                  type="button"
                  className="toggle-chip"
                  aria-pressed={all || selected.includes(v.value)}
                  onClick={() => toggle(v.value)}
                  disabled={disabled}
                  style={all ? { borderStyle: "dashed" } : undefined}
                >
                  {v.swatch && <span className="swatch" style={{ background: v.swatch }} />}
                  {v.value}
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
