"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/dialogs";
import { RowMenu } from "@/components/row-menu";
import { useUser } from "@/components/user-context";
import { api, ApiError } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { priceRange } from "@/lib/template-ops";
import { MAX_VARIANTS, type PreviewResult, type TemplateConfig, type TemplateDetail, type TemplateMeta } from "@/lib/template-types";
import { ContentTab } from "./content-tab";
import { DefaultsTab } from "./defaults-tab";
import { FormTab } from "./form-tab";
import { OptionsTab } from "./options-tab";
import { PricingTab } from "./pricing-tab";
import { VariantsTab } from "./variants-tab";

type TabId = "options" | "pricing" | "variants" | "content" | "defaults" | "form";

const TABS: { id: TabId; label: string; areas: string[] }[] = [
  { id: "options", label: "Option", areas: ["options"] },
  { id: "pricing", label: "Giá và phụ phí", areas: ["groups", "surcharges"] },
  { id: "variants", label: "Biến thể và SKU", areas: ["variants", "overrides", "sku"] },
  { id: "content", label: "Mô tả và SEO", areas: ["content"] },
  { id: "defaults", label: "Mặc định khi đăng", areas: [] },
  { id: "form", label: "Form cá nhân hoá", areas: ["personalization"] },
];
const tabOf = (area: string): TabId => TABS.find((t) => t.areas.includes(area))?.id ?? "options";

type Notice = { kind: "success" | "danger" | "warning"; text: string; reload?: boolean } | null;

export function TemplateEditor({ initial, kinds }: { initial: TemplateDetail; kinds: string[] }) {
  const router = useRouter();
  const me = useUser();
  const readOnly = me.role !== "ADMIN";
  const [meta, setMeta] = useState<TemplateMeta>({ name: initial.name, code: initial.code, kind: initial.kind, notes: initial.notes });
  const [config, setConfig] = useState<TemplateConfig>(initial.config);
  const [version, setVersion] = useState(initial.version);
  const [status, setStatus] = useState(initial.status);
  const [updatedAt, setUpdatedAt] = useState(initial.updatedAt);
  const [saved, setSaved] = useState(() => JSON.stringify({ meta: { name: initial.name, code: initial.code, kind: initial.kind, notes: initial.notes }, config: initial.config }));
  const [tab, setTab] = useState<TabId>("options");
  const [showIssues, setShowIssues] = useState(false);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [sampleTitle, setSampleTitle] = useState("");
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const seq = useRef(0);

  const current = useMemo(() => JSON.stringify({ meta, config }), [meta, config]);
  const dirty = !readOnly && current !== saved;

  useEffect(() => {
    const id = ++seq.current;
    const handle = setTimeout(() => {
      api<PreviewResult>("/templates/preview", { body: { name: meta.name, code: meta.code, sampleTitle, config } })
        .then((r) => {
          if (id === seq.current) setPreview(r);
        })
        .catch((err) => {
          if (id === seq.current) setNotice({ kind: "danger", text: err instanceof ApiError ? err.message : "Không tính được biến thể" });
        });
    }, 300);
    return () => clearTimeout(handle);
  }, [config, meta.name, meta.code, sampleTitle]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const analysis = preview?.analysis ?? null;
  const errorsByTab = useMemo(() => {
    const m = new Map<TabId, number>();
    for (const e of analysis?.errors ?? []) m.set(tabOf(e.area), (m.get(tabOf(e.area)) ?? 0) + 1);
    return m;
  }, [analysis]);

  async function save() {
    setBusy("save");
    setNotice(null);
    try {
      const { template } = await api<{ template: TemplateDetail }>(`/templates/${initial.id}`, {
        method: "PUT",
        body: { ...meta, config, version },
      });
      setVersion(template.version);
      setUpdatedAt(template.updatedAt);
      setMeta({ name: template.name, code: template.code, kind: template.kind, notes: template.notes });
      setConfig(template.config);
      setSaved(JSON.stringify({ meta: { name: template.name, code: template.code, kind: template.kind, notes: template.notes }, config: template.config }));
      setNotice(
        analysis?.errors.length
          ? { kind: "warning", text: `Đã lưu. Template còn ${analysis.errors.length} lỗi: chưa xuất CSV hay đăng sản phẩm được.` }
          : { kind: "success", text: "Đã lưu template" },
      );
    } catch (err) {
      const conflict = err instanceof ApiError && err.status === 409 && err.message.includes("người khác");
      setNotice({ kind: "danger", text: err instanceof ApiError ? err.message : "Không lưu được", reload: conflict });
    } finally {
      setBusy(null);
    }
  }

  async function duplicate() {
    setBusy("dup");
    try {
      const { template } = await api<{ template: TemplateDetail }>(`/templates/${initial.id}/duplicate`, { method: "POST" });
      router.push(`/templates/${template.id}`);
    } catch (err) {
      setNotice({ kind: "danger", text: err instanceof ApiError ? err.message : "Không nhân bản được" });
      setBusy(null);
    }
  }

  async function exportCsv() {
    setBusy("csv");
    setNotice(null);
    try {
      const res = await fetch(`/api/templates/${initial.id}/export.csv?title=${encodeURIComponent(sampleTitle)}`, { credentials: "same-origin" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        const m = body?.message;
        throw new Error(Array.isArray(m) ? m.join(". ") : m ?? "Không xuất được CSV");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "template.csv";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setNotice({ kind: "danger", text: err instanceof Error ? err.message : "Không xuất được CSV" });
    } finally {
      setBusy(null);
    }
  }

  async function setArchived(archived: boolean) {
    setBusy("archive");
    try {
      const { template } = await api<{ template: TemplateDetail }>(`/templates/${initial.id}/${archived ? "archive" : "restore"}`, { method: "POST" });
      setStatus(template.status);
      setNotice({ kind: "success", text: archived ? "Đã lưu trữ. User không còn thấy template này." : "Đã khôi phục template" });
    } catch (err) {
      setNotice({ kind: "danger", text: err instanceof ApiError ? err.message : "Thao tác thất bại" });
    } finally {
      setBusy(null);
      setConfirmArchive(false);
    }
  }

  const tabMeta: Partial<Record<TabId, string>> = {
    options: String(config.options.length),
    pricing: String(config.groups.length + config.surcharges.length),
    variants: analysis ? String(analysis.variantCount) : "",
    form: config.personalization.enabled ? String(config.personalization.fields.length) : "",
  };
  const errors = analysis?.errors ?? [];
  const warnings = analysis?.warnings ?? [];
  const over = (analysis?.variantCount ?? 0) > MAX_VARIANTS;

  return (
    <>
      <header className="tpl-head3">
        <div className="wrap">
          <Link href="/templates" className="small" style={{ textDecoration: "none" }}>← Template</Link>
          <div className="tpl-title">
            <div className="row" style={{ gap: 10, minWidth: 0 }}>
              <h1 style={{ fontSize: 22 }}>{meta.name || "Template"}</h1>
              <span className="chip chip-neutral mono">{meta.code}</span>
              {status === "ARCHIVED" && <span className="chip chip-warning">Đã lưu trữ</span>}
              <span className={`chip ${over ? "chip-danger" : "chip-info"}`}>{analysis ? `${analysis.variantCount} / ${MAX_VARIANTS} biến thể` : "…"}</span>
              {analysis && <span className="chip chip-neutral">Giá {priceRange(analysis.priceMin, analysis.priceMax)}</span>}
              {analysis &&
                (errors.length === 0 && warnings.length === 0 ? (
                  <span className="chip chip-success">✓ Không có lỗi</span>
                ) : (
                  <button type="button" className={`issue-pill ${errors.length ? "err" : "warn"}`} style={{ height: 24 }} aria-expanded={showIssues} onClick={() => setShowIssues((v) => !v)}>
                    {[errors.length && `${errors.length} lỗi`, warnings.length && `${warnings.length} cảnh báo`].filter(Boolean).join(" · ")}
                    <span aria-hidden="true">{showIssues ? "▴" : "▾"}</span>
                  </button>
                ))}
            </div>
            {!readOnly && (
              <div className="row" style={{ gap: 8 }}>
                <span className="small" role="status" style={{ color: dirty ? "var(--warning)" : "var(--text-muted)", marginRight: 4 }}>
                  {dirty ? "● Chưa lưu" : `Đã lưu · v${version} · ${formatDateTime(updatedAt)}`}
                </span>
                <button type="button" className="btn" onClick={exportCsv} disabled={busy !== null || dirty} title={dirty ? "Lưu trước khi xuất" : undefined}>
                  {busy === "csv" ? "Đang xuất…" : "Xuất CSV"}
                </button>
                <RowMenu
                  label="Thao tác khác"
                  items={[
                    { label: "Nhân bản", onSelect: duplicate },
                    status === "ACTIVE"
                      ? { label: "Lưu trữ", onSelect: () => setConfirmArchive(true), danger: true }
                      : { label: "Khôi phục", onSelect: () => setArchived(false) },
                  ]}
                />
                <button type="button" className="btn btn-primary" onClick={save} disabled={!dirty || busy !== null}>
                  {busy === "save" ? "Đang lưu…" : "Lưu template"}
                </button>
              </div>
            )}
            {readOnly && <span className="chip chip-neutral">Chỉ xem</span>}
          </div>
          {showIssues && (errors.length > 0 || warnings.length > 0) && (
            <ul className="issue-list issues-panel">
              {errors.map((e, i) => (
                <li key={`e${i}`}><button type="button" onClick={() => setTab(tabOf(e.area))} style={{ color: "var(--danger)" }}>✕ {e.message}</button></li>
              ))}
              {warnings.map((w, i) => (
                <li key={`w${i}`}><button type="button" onClick={() => setTab(tabOf(w.area))} style={{ color: "var(--warning)" }}>! {w.message}</button></li>
              ))}
              {(analysis?.notes ?? []).map((n, i) => <li key={`n${i}`} className="muted">· {n.message}</li>)}
            </ul>
          )}
          <div className="tabs" role="tablist" aria-label="Phần của template">
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className="tab" onClick={() => setTab(t.id)}>
                {t.label}
                {errorsByTab.get(t.id) ? (
                  <span className="badge" aria-label={`${errorsByTab.get(t.id)} lỗi`}>{errorsByTab.get(t.id)}</span>
                ) : tabMeta[t.id] ? (
                  <span className="xs muted" style={{ fontWeight: 500 }}>{tabMeta[t.id]}</span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="wrap stack" style={{ gap: 20, paddingTop: 20 }}>
        {notice && (
          <div role={notice.kind === "danger" ? "alert" : "status"} className={`alert alert-${notice.kind}`}>
            <span style={{ flex: 1 }}>{notice.text}</span>
            {notice.reload && <button type="button" className="btn btn-sm" onClick={() => window.location.reload()}>Tải lại</button>}
            <button type="button" onClick={() => setNotice(null)} aria-label="Đóng thông báo" style={{ border: 0, background: "none", cursor: "pointer", color: "inherit" }}>✕</button>
          </div>
        )}
        <fieldset disabled={readOnly} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }} className="stack">
          <GeneralCard meta={meta} onChange={setMeta} kinds={kinds} />
          <div role="tabpanel" aria-label={TABS.find((t) => t.id === tab)!.label}>
            {tab === "options" && <OptionsTab config={config} onChange={setConfig} readOnly={readOnly} />}
            {tab === "pricing" && <PricingTab config={config} analysis={analysis} onChange={setConfig} readOnly={readOnly} />}
            {tab === "variants" && <VariantsTab config={config} preview={preview} onChange={setConfig} readOnly={readOnly} templateCode={meta.code.toUpperCase()} />}
            {tab === "content" && <ContentTab config={config} preview={preview} onChange={setConfig} readOnly={readOnly} sampleTitle={sampleTitle} onSampleTitle={setSampleTitle} />}
            {tab === "defaults" && <DefaultsTab config={config} onChange={setConfig} readOnly={readOnly} />}
            {tab === "form" && <FormTab config={config} onChange={setConfig} readOnly={readOnly} />}
          </div>
        </fieldset>
      </div>

      <ConfirmDialog
        open={confirmArchive}
        title={`Lưu trữ ${meta.name}?`}
        confirmLabel="Lưu trữ"
        danger
        pending={busy === "archive"}
        onConfirm={() => setArchived(true)}
        onCancel={() => setConfirmArchive(false)}
      >
        User sẽ không thấy và không đăng được từ template này. Sản phẩm đã đăng không bị ảnh hưởng. Khôi phục lại được bất cứ lúc nào.
      </ConfirmDialog>
    </>
  );
}

function GeneralCard({ meta, onChange, kinds }: { meta: TemplateMeta; onChange: (m: TemplateMeta) => void; kinds: string[] }) {
  return (
    <section className="card" style={{ padding: 20, gap: 0 }} aria-label="Thông tin chung">
      <div className="grid-4">
        <div className="field">
          <label htmlFor="t-name">Tên template</label>
          <input id="t-name" className="input" value={meta.name} onChange={(e) => onChange({ ...meta, name: e.target.value })} maxLength={120} />
        </div>
        <div className="field">
          <label htmlFor="t-code">Mã (dùng trong SKU)</label>
          <input id="t-code" className="input mono" value={meta.code} onChange={(e) => onChange({ ...meta, code: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 20) })} />
        </div>
        <div className="field">
          <label htmlFor="t-kind">Loại</label>
          <input id="t-kind" className="input" list="kind-list" value={meta.kind} onChange={(e) => onChange({ ...meta, kind: e.target.value })} placeholder="Áo, Cốc, Lịch…" maxLength={60} />
          <datalist id="kind-list">{kinds.map((k) => <option key={k} value={k} />)}</datalist>
        </div>
        <div className="field">
          <label htmlFor="t-notes">Ghi chú nội bộ</label>
          <input id="t-notes" className="input" value={meta.notes} onChange={(e) => onChange({ ...meta, notes: e.target.value })} placeholder="Nhà in, phôi áo, lưu ý khi đăng…" maxLength={2000} />
        </div>
      </div>
    </section>
  );
}
