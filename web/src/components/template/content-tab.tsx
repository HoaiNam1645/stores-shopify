"use client";

import { useState } from "react";
import type { PreviewResult, TemplateConfig } from "@/lib/template-types";

interface Props {
  config: TemplateConfig;
  preview: PreviewResult | null;
  onChange: (c: TemplateConfig) => void;
  readOnly: boolean;
  sampleTitle: string;
  onSampleTitle: (t: string) => void;
}

type Field = keyof TemplateConfig["content"];

const TOKEN_HELP: Record<string, string> = {
  title: "tên sản phẩm",
  template_name: "tên template",
  store_name: "tên store",
  price_min: "giá thấp nhất",
  price_max: "giá cao nhất",
};

const FIELD_ID: Record<Field, string> = {
  descriptionHtml: "c-desc",
  seoTitle: "c-seo-title",
  seoDescription: "c-seo-desc",
  handle: "c-handle",
};

export function ContentTab({ config, preview, onChange, readOnly, sampleTitle, onSampleTitle }: Props) {
  const [lastField, setLastField] = useState<Field>("descriptionHtml");

  function set(field: Field, value: string) {
    onChange({ ...config, content: { ...config.content, [field]: value } });
  }

  function insert(token: string) {
    const field = lastField;
    const el = document.getElementById(FIELD_ID[field]) as HTMLInputElement | HTMLTextAreaElement | null;
    const text = `{{${token}}}`;
    const current = config.content[field];
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    set(field, current.slice(0, start) + text + current.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + text.length, start + text.length);
    });
  }

  const bind = (field: Field) => ({
    value: config.content[field],
    onFocus: () => setLastField(field),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(field, e.target.value),
  });

  const optionNames = Object.fromEntries(config.options.map((o) => [o.key, `các giá trị ${o.name}`]));
  const rendered = preview?.content;

  return (
    <div className="split" style={{ gap: 20 }}>
      <section className="card" style={{ padding: 20, gap: 16, flex: "3 1 480px" }} aria-labelledby="content-title">
        <div className="card-head">
          <div>
            <h3 id="content-title">Nội dung mẫu</h3>
            <p>Biến được điền khi đăng; biến option thay bằng danh sách giá trị đang bật.</p>
          </div>
        </div>
        {!readOnly && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: 12, background: "var(--bg)", borderRadius: 8 }}>
            <span className="xs muted" style={{ fontWeight: 600 }}>Bấm để chèn vào ô đang chọn</span>
            <div className="row" style={{ gap: 6 }}>
              {(preview?.tokens.content ?? []).map((t) => (
                <button key={t} type="button" className="token" title={TOKEN_HELP[t] ?? optionNames[t]} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(t)}>
                  {`{{${t}}}`}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="field">
          <label htmlFor="c-desc">Mô tả (HTML)</label>
          <textarea id="c-desc" className="input mono" rows={10} {...bind("descriptionHtml")} />
        </div>
        <div className="field">
          <label htmlFor="c-seo-title">SEO title</label>
          <input id="c-seo-title" className="input" {...bind("seoTitle")} />
          <span className="hint">{(rendered?.seoTitle ?? "").length}/70 ký tự sau khi điền biến (Google thường cắt sau ~60–70)</span>
        </div>
        <div className="field">
          <label htmlFor="c-seo-desc">Meta description</label>
          <textarea id="c-seo-desc" className="input" rows={3} {...bind("seoDescription")} />
          <span className="hint">{(rendered?.seoDescription ?? "").length}/160 ký tự sau khi điền biến</span>
        </div>
        <div className="field">
          <label htmlFor="c-handle">Handle (URL)</label>
          <input id="c-handle" className="input mono" {...bind("handle")} />
          <span className="hint">Tự bỏ dấu, chữ thường, nối bằng dấu -. Trùng handle trên store thì lúc đăng sẽ thêm hậu tố.</span>
        </div>
      </section>

      <section className="card" style={{ padding: 20, gap: 16, flex: "2 1 360px", alignSelf: "flex-start" }} aria-labelledby="preview-title">
        <div className="card-head"><div><h3 id="preview-title">Xem trước</h3></div></div>
        <div className="field">
          <label htmlFor="c-sample">Tên sản phẩm mẫu để xem trước</label>
          <input id="c-sample" className="input" value={sampleTitle} onChange={(e) => onSampleTitle(e.target.value)} placeholder="Ví dụ: Áo thun Gia đình – Mẫu 1" />
        </div>
        <section style={{ display: "flex", flexDirection: "column", gap: 4, padding: 12, border: "1px solid var(--border)", borderRadius: 8 }} aria-labelledby="serp-title">
          <h2 id="serp-title" className="small muted" style={{ fontWeight: 600 }}>Trên Google</h2>
          <div className="xs" style={{ color: "#1a7f37" }}>tên-store.com › products › {rendered?.handle || "…"}</div>
          <div style={{ color: "#1a0dab", fontSize: 18, lineHeight: 1.3 }}>{rendered?.seoTitle || "—"}</div>
          <div className="small" style={{ color: "var(--text-2)" }}>{rendered?.seoDescription || "Chưa có meta description: Google tự lấy đoạn trong trang."}</div>
        </section>
        <section style={{ display: "flex", flexDirection: "column", gap: 8 }} aria-labelledby="desc-prev-title">
          <h2 id="desc-prev-title" className="small muted" style={{ fontWeight: 600 }}>Mô tả trên trang sản phẩm</h2>
          <iframe
            title="Xem trước mô tả"
            sandbox=""
            srcDoc={`<!doctype html><meta charset="utf-8"><body style="font:14px/1.5 system-ui,sans-serif;margin:0;color:#18181b">${rendered?.descriptionHtml ?? ""}</body>`}
            style={{ width: "100%", height: 280, border: "1px solid var(--border)", borderRadius: 8, background: "#fff" }}
          />
        </section>
      </section>
    </div>
  );
}
