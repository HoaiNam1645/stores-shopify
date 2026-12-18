"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { DataTable, type Column } from "@/components/data-table";
import { api, ApiError } from "@/lib/api";
import type { BatchSettings, BatchView, ReviewRow } from "@/lib/batches";
import { CONFIDENCE, NO_RULE } from "@/lib/ideas";
import { ideaHref, ideaKey, MAX_BATCH, useIdeaSelection, type SelectedIdea } from "@/lib/idea-selection";
import { priceRange, type PublishStatus } from "@/lib/listing-types";
import { PriceSourceControl } from "../price-source";
import type { Store } from "@/lib/types";

interface TemplateItem {
  id: string;
  name: string;
  code: string;
  kind: string;
  variantCount: number;
  errorCount: number;
}

/** Kết quả xem lại một dòng, gắn với khoá cấu hình đã dùng (đổi cấu hình/tên → xem lại). */
type RowResult = { rk: string; data: ReviewRow | null; error: string | null };

/** Số dòng xem lại song song (mỗi dòng có thể gọi Feline lần đầu, giới hạn 60 request/phút). */
const REVIEW_CONCURRENCY = 3;

const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function BulkPublish() {
  const router = useRouter();
  const sel = useIdeaSelection();
  const [templates, setTemplates] = useState<TemplateItem[] | null>(null);
  const [stores, setStores] = useState<Store[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cfg, setCfg] = useState<BatchSettings>({ templateId: "", storeIds: [], status: "DRAFT", descriptionSource: "TIKTOK", priceSource: "TIKTOK", priceRule: NO_RULE });
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [included, setIncluded] = useState<Record<string, boolean>>({});
  /** Template chọn tay cho từng dòng (ghi đè tự nhận diện / template chung). */
  const [rowTpl, setRowTpl] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, RowResult>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const gen = useRef(0);

  useEffect(() => {
    Promise.all([api<{ templates: TemplateItem[] }>("/templates"), api<{ stores: Store[] }>("/stores")])
      .then(([t, s]) => {
        setTemplates(t.templates);
        setStores(s.stores);
        const connected = s.stores.filter((x) => x.status === "CONNECTED");
        setCfg((prev) => ({
          ...prev,
          storeIds: prev.storeIds.length ? prev.storeIds : connected.length === 1 ? [connected[0]!.id] : [],
        }));
      })
      .catch((err) => setLoadError(errText(err, "Không tải được template và store")));
  }, []);

  const debTitles = useDebounced(titles, 600);
  // Chờ gõ xong số điều chỉnh giá rồi mới kiểm tra lại cả lô.
  const ruleKey = useDebounced(JSON.stringify(cfg.priceRule), 500);
  const ruleTyping = ruleKey !== JSON.stringify(cfg.priceRule);
  const cfgKey = `${cfg.templateId}|${[...cfg.storeIds].sort().join(",")}|${cfg.status}|${cfg.descriptionSource}|${cfg.priceSource}|${ruleKey}`;
  const rkOf = (x: SelectedIdea, t: Record<string, string>) => `${cfgKey}|${rowTpl[ideaKey(x)] ?? ""}|${t[ideaKey(x)] ?? ""}`;
  const ready = cfg.storeIds.length > 0;
  const auto = !cfg.templateId;

  // Xem lại từng dòng còn thiếu hoặc đã cũ (đổi cấu hình, sửa tên). Kết quả đổ vào dần.
  useEffect(() => {
    if (!ready) return;
    const my = ++gen.current;
    const queue = sel.list.filter((x) => results[ideaKey(x)]?.rk !== rkOf(x, debTitles));
    if (!queue.length) return;
    const worker = async () => {
      for (let x = queue.shift(); x && my === gen.current; x = queue.shift()) {
        const key = ideaKey(x);
        const rk = rkOf(x, debTitles);
        const title = debTitles[key];
        try {
          const templateId = rowTpl[key] || cfg.templateId;
          const data = await api<ReviewRow>("/listing-batches/review", {
            body: {
              storeIds: cfg.storeIds,
              status: cfg.status,
              descriptionSource: cfg.descriptionSource,
              priceSource: cfg.priceSource,
              priceRule: JSON.parse(ruleKey),
              storeId: x.storeId,
              productId: x.productId,
              ...(templateId ? { templateId } : {}),
              ...(title ? { title } : {}),
            },
          });
          if (my === gen.current) setResults((prev) => ({ ...prev, [key]: { rk, data, error: null } }));
        } catch (err) {
          if (my === gen.current) setResults((prev) => ({ ...prev, [key]: { rk, data: null, error: errText(err, "Không kiểm tra được") } }));
        }
      }
    };
    void Promise.all(Array.from({ length: REVIEW_CONCURRENCY }, worker));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chạy lại theo cấu hình, tên (đã chờ gõ xong) và danh sách chọn
  }, [cfgKey, debTitles, sel.list, ready, rowTpl]);

  const rows = useMemo(
    () =>
      sel.list.map((x) => {
        const key = ideaKey(x);
        const r = results[key];
        const fresh = r && r.rk === rkOf(x, debTitles) && titles[key] === debTitles[key];
        const data = r?.data ?? null;
        const manual = !!rowTpl[key];
        // Chưa có template (tự nhận diện không chắc, chưa chọn tay): không đăng được.
        const needTemplate = !!data && !data.templateId;
        // Tự nhận diện chưa chắc chắn: bỏ tick sẵn, người đăng tick = xác nhận.
        const unsure = auto && !manual && !!data?.templateId && data.suggestion.confidence !== "high";
        const blocked = !!r?.error || needTemplate || (data?.errors ?? 0) > 0;
        const defaultOn = !!data && data.errors === 0 && data.duplicate.length === 0 && !unsure;
        const on = !blocked && !!data && (included[key] ?? defaultOn);
        return { key, item: x, r, data, loading: !fresh, blocked, on, manual, needTemplate, unsure };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rkOf theo cfgKey
    [sel.list, results, cfgKey, debTitles, titles, included, rowTpl, auto],
  );

  const loadingCount = rows.filter((r) => r.loading).length;
  const chosen = rows.filter((r) => r.on && !r.loading);
  const errorRows = rows.filter((r) => !r.loading && r.blocked && !r.needTemplate);
  const needTplRows = rows.filter((r) => !r.loading && r.needTemplate);
  const unsureRows = rows.filter((r) => !r.loading && r.unsure && !r.on);
  const dupRows = rows.filter((r) => !r.loading && (r.data?.duplicate.length ?? 0) > 0);
  const issueRows = rows.filter((r) => !r.loading && (r.r?.error || r.needTemplate || r.unsure || (r.data?.checks.length ?? 0) > 0));
  const canSubmit = ready && !submitting && !ruleTyping && loadingCount === 0 && chosen.length > 0;
  const selectedStores = (stores ?? []).filter((s) => cfg.storeIds.includes(s.id));
  const template = templates?.find((t) => t.id === cfg.templateId);

  async function submit() {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const items = chosen.map((r) => ({ storeId: r.item.storeId, productId: r.item.productId, title: titles[r.key]?.trim() || r.data!.title, templateId: r.data!.templateId! }));
      const res = await api<{ batch: BatchView }>("/listing-batches", {
        body: { storeIds: cfg.storeIds, status: cfg.status, descriptionSource: cfg.descriptionSource, priceSource: cfg.priceSource, priceRule: JSON.parse(ruleKey), items },
      });
      sel.remove(items);
      router.push(`/publish/batches/${res.batch.id}`);
    } catch (err) {
      setSubmitError(errText(err, "Không tạo được lô đăng"));
      setSubmitting(false);
    }
  }

  const columns: Column<(typeof rows)[number]>[] = [
    {
      key: "pick",
      header: "Đăng",
      width: 64,
      render: (r) => (
        <input
          type="checkbox"
          aria-label={`Đăng ${r.item.title}`}
          checked={r.on}
          disabled={r.loading || r.blocked || submitting}
          onChange={(e) => setIncluded((prev) => ({ ...prev, [r.key]: e.target.checked }))}
        />
      ),
    },
    {
      key: "product",
      header: "Sản phẩm",
      render: (r) => (
        <div className="row bulk-prod" style={{ gap: 10, flexWrap: "nowrap" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- ảnh CDN TikTok */}
          {r.item.image ? <img className="bulk-thumb" src={r.item.image} alt="" referrerPolicy="no-referrer" /> : <span className="bulk-thumb" />}
          <div className="stack" style={{ gap: 2, minWidth: 0, flex: 1 }}>
            <input
              className="input input-sm"
              aria-label={`Tên sản phẩm ${r.item.title}`}
              value={titles[r.key] ?? r.data?.title ?? ""}
              placeholder={!ready && !r.data ? r.item.title : r.loading && !r.data ? "Đang lấy tên…" : "Tên sản phẩm"}
              maxLength={255}
              disabled={submitting || (!r.data && !titles[r.key])}
              onChange={(e) => setTitles((prev) => ({ ...prev, [r.key]: e.target.value }))}
            />
            <span className="xs muted" title={r.data?.originalTitle ?? r.item.title}>
              {r.item.storeName} · <Link href={ideaHref(r.item)} target="_blank" rel="noopener">{r.item.storeId === 0 ? "List Ideas" : "TikTok"}</Link>
            </span>
          </div>
        </div>
      ),
    },
    {
      key: "template",
      header: "Template",
      width: 210,
      render: (r) => {
        const d = r.data;
        const value = rowTpl[r.key] ?? d?.templateId ?? "";
        const cands = d?.suggestion.candidates ?? [];
        const byId = new Map(cands.map((c) => [c.templateId, c]));
        const list = [...(templates ?? [])].filter((t) => t.errorCount === 0).sort((a, b) => (byId.has(b.id) ? 1 : 0) - (byId.has(a.id) ? 1 : 0));
        const conf = d && auto && !r.manual ? CONFIDENCE[d.suggestion.confidence] : null;
        return (
          <div className="bulk-tpl">
            <select
              className="input input-sm"
              aria-label={`Template cho ${r.item.title}`}
              value={value}
              disabled={submitting || !d}
              onChange={(e) => {
                const id = e.target.value;
                setRowTpl((prev) => ({ ...prev, [r.key]: id }));
                // Chọn tay = đã xác nhận: tick lại theo kết quả kiểm tra mới.
                setIncluded((prev) => {
                  const next = { ...prev };
                  delete next[r.key];
                  return next;
                });
              }}
            >
              {!value && <option value="">— Chọn template —</option>}
              {list.map((t) => (
                <option key={t.id} value={t.id} title={t.name}>
                  {t.code}
                </option>
              ))}
            </select>
            {!ready && !d ? (
              <span className="xs muted">Chờ chọn store</span>
            ) : r.loading && !d ? (
              <span className="xs muted">Đang nhận diện…</span>
            ) : (
              <span className="row" style={{ gap: 6 }}>
                {r.manual ? (
                  <span className="xs muted">Chọn tay</span>
                ) : conf ? (
                  <span className={`chip ${r.unsure && r.on ? "chip-success" : conf.chip}`} title={d!.suggestion.summary}>
                    {r.unsure && r.on ? "Đã xác nhận" : conf.label}
                  </span>
                ) : null}
                {value && byId.get(value) && <span className="xs muted" title="Biến thể TikTok template bán được">khớp {byId.get(value)!.covered}/{byId.get(value)!.total}</span>}
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: "variants",
      header: "Biến thể",
      width: 100,
      render: (r) => (r.data?.templateId ? <span title={`${r.data.variantCount} trên ${r.data.templateVariantCount} biến thể của template`}>{r.data.variantCount}/{r.data.templateVariantCount}</span> : <span className="muted">—</span>),
    },
    { key: "images", header: "Ảnh", width: 70, render: (r) => (r.data ? r.data.imageCount : <span className="muted">—</span>) },
    {
      key: "reviews",
      header: "Review",
      width: 130,
      render: (r) => {
        const source = r.data?.reviewSource;
        if (!r.data) return <span className="muted">—</span>;
        if (!source) return <span className="chip chip-warning">Không tìm thấy</span>;
        return <span className="chip chip-success" title={source.sourceTitle ?? source.title}>{Math.min(10, source.available)} review</span>;
      },
    },
    {
      key: "price",
      header: "Giá",
      width: 130,
      render: (r) => {
        const d = r.data;
        if (!d?.templateId) return <span className="muted">—</span>;
        const p = d.pricing;
        const note =
          p.source === "TEMPLATE"
            ? "Theo template"
            : p.unpriced
              ? `Giá gốc · ${p.unpriced} theo template`
              : "Theo giá gốc";
        return (
          <span className="stack" style={{ gap: 0 }}>
            <span>{priceRange(d.priceMin, d.priceMax)}</span>
            <span className={`xs ${p.source === "TIKTOK" && p.unpriced ? "text-warning" : "muted"}`} title={p.merged ? `${p.merged} biến thể gộp nhiều giá gốc, lấy giá thấp nhất` : undefined}>
              {note}
            </span>
          </span>
        );
      },
    },
    {
      key: "checks",
      header: "Kiểm tra",
      width: 200,
      render: (r) => {
        // Chưa chọn store thì chưa kiểm tra (không hiện như đang tải).
        if (!ready) return <span className="chip chip-warning">Chọn store ở mục 1</span>;
        if (r.loading) return <span className="muted small">Đang kiểm tra…</span>;
        if (r.r?.error) return <span className="chip chip-danger" title={r.r.error}>Lỗi: {r.r.error}</span>;
        const d = r.data!;
        if (r.needTemplate) return <span className="chip chip-danger" title={d.suggestion.summary}>Chọn template</span>;
        if (r.unsure && !r.on) return <span className="chip chip-warning" title={d.suggestion.summary}>Tick để xác nhận</span>;
        const warn = d.checks.filter((c) => c.level === "warning").length;
        const all = d.checks.map((c) => c.message).join("\n");
        if (d.errors) return <span className="chip chip-danger" title={all}>{d.errors} lỗi{warn ? ` · ${warn} cảnh báo` : ""}</span>;
        if (d.duplicate.length) return <span className="chip chip-warning" title={all}>Đã đăng trước đó</span>;
        if (warn) return <span className="chip chip-warning" title={all}>{warn} cảnh báo</span>;
        return <span className="chip chip-success">Sẵn sàng</span>;
      },
    },
    {
      key: "remove",
      header: "Bỏ khỏi danh sách",
      width: 80,
      actions: true,
      render: (r) => (
        <button type="button" className="btn btn-sm" aria-label={`Bỏ ${r.item.title} khỏi danh sách`} disabled={submitting} onClick={() => sel.remove([r.item])}>
          ✕
        </button>
      ),
    },
  ];

  if (loadError) return <div role="alert" className="alert alert-danger">{loadError}</div>;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Đăng hàng loạt từ Ideas</h1>
          <p className="sub">Template tự nhận diện theo từng sản phẩm (hoặc một template cho cả lô), cùng store và trạng thái. Tên, ảnh, mô tả lấy từ sản phẩm gốc (TikTok, List Ideas); option theo template.</p>
        </div>
        <Link href="/publish/batches" className="btn">Các lô đã đăng</Link>
      </div>

      {sel.list.length === 0 ? (
        <div className="card empty">
          <div className="title">Chưa chọn sản phẩm nào</div>
          <p className="muted">Vào Ideas TikTok hoặc một lần cào ở List Ideas, tick các sản phẩm muốn đăng (tối đa {MAX_BATCH} mỗi lô) rồi bấm “Đăng hàng loạt”.</p>
          <div className="row" style={{ gap: 8, justifyContent: "center" }}>
            <Link href="/ideas" className="btn btn-primary">Mở Ideas TikTok</Link>
            <Link href="/list-ideas" className="btn">Mở List Ideas</Link>
          </div>
        </div>
      ) : (
        <>
          <section className="card" aria-labelledby="h-cfg">
            <h2 id="h-cfg"><span className="step-no">1.</span> Cấu hình chung</h2>
            <div className="grid-2" style={{ alignItems: "start" }}>
              <div className="stack" style={{ gap: 14 }}>
                <div className="field">
                  <label htmlFor="b-tpl">Template</label>
                  <select
                    id="b-tpl"
                    className="input"
                    value={cfg.templateId}
                    disabled={!templates || submitting}
                    onChange={(e) => {
                      setCfg({ ...cfg, templateId: e.target.value });
                      setRowTpl({});
                      setIncluded({});
                    }}
                  >
                    <option value="">{templates ? "Tự nhận diện cho từng sản phẩm (khuyên dùng)" : "Đang tải…"}</option>
                    {(templates ?? []).map((t) => (
                      <option key={t.id} value={t.id} disabled={t.errorCount > 0}>
                        {t.name} ({t.code}){t.kind ? ` · ${t.kind}` : ""} · {t.variantCount} biến thể{t.errorCount ? " · đang lỗi" : ""}
                      </option>
                    ))}
                  </select>
                  <span className="hint">
                    {auto
                      ? "Mỗi sản phẩm được so với mọi template; chỉ tự chọn khi khớp gần hết biến thể TikTok và đúng loại sản phẩm. Dòng chưa chắc phải xác nhận hoặc chọn tay."
                      : "Cả lô dùng template này; đổi riêng từng dòng ở cột Template."}{" "}
                    Màu, size TikTok không bán được tắt sẵn theo từng sản phẩm.
                  </span>
                </div>
                <fieldset className="plain-fieldset" disabled={submitting}>
                  <legend className="label">Mô tả</legend>
                  <div className="row" style={{ gap: 16 }}>
                    <label className="check"><input type="radio" name="b-desc" checked={cfg.descriptionSource === "TIKTOK"} onChange={() => setCfg({ ...cfg, descriptionSource: "TIKTOK" })} /> Từ sản phẩm gốc</label>
                    <label className="check"><input type="radio" name="b-desc" checked={cfg.descriptionSource === "TEMPLATE"} onChange={() => setCfg({ ...cfg, descriptionSource: "TEMPLATE" })} /> {auto ? "Của template từng sản phẩm" : `Của template${template ? ` ${template.name}` : ""}`}</label>
                  </div>
                </fieldset>
                <PriceSourceControl source={cfg.priceSource} rule={cfg.priceRule} disabled={submitting} onChange={(priceSource, priceRule) => setCfg({ ...cfg, priceSource, priceRule })} />
              </div>
              <div className="stack" style={{ gap: 14 }}>
                <fieldset className="plain-fieldset" disabled={submitting}>
                  <legend className="label">Đăng lên</legend>
                  {stores !== null && stores.length > 0 && cfg.storeIds.length === 0 && (
                    <p className="small text-warning" role="status" style={{ margin: "0 0 8px" }}>
                      Chọn ít nhất một store để bắt đầu nhận diện template và kiểm tra.
                    </p>
                  )}
                  {stores === null ? (
                    <p className="muted small">Đang tải…</p>
                  ) : stores.length === 0 ? (
                    <p className="small muted">Bạn chưa được cấp store nào. Liên hệ Admin.</p>
                  ) : (
                    <div className="stack" style={{ gap: 8 }}>
                      {stores.map((s) => (
                        <label key={s.id} className="check">
                          <input
                            type="checkbox"
                            checked={cfg.storeIds.includes(s.id)}
                            disabled={s.status !== "CONNECTED"}
                            onChange={(e) => setCfg({ ...cfg, storeIds: e.target.checked ? [...cfg.storeIds, s.id] : cfg.storeIds.filter((x) => x !== s.id) })}
                          />
                          <span>{s.name} <span className="muted small">· {s.status === "CONNECTED" ? s.currency ?? "—" : "mất kết nối"}</span></span>
                        </label>
                      ))}
                    </div>
                  )}
                </fieldset>
                <fieldset className="plain-fieldset" disabled={submitting}>
                  <legend className="label">Trạng thái</legend>
                  <div className="row" style={{ gap: 16 }}>
                    {(["DRAFT", "ACTIVE"] as PublishStatus[]).map((st) => (
                      <label key={st} className="check">
                        <input type="radio" name="b-status" checked={cfg.status === st} onChange={() => setCfg({ ...cfg, status: st })} />
                        {st === "DRAFT" ? "Draft (kiểm tra rồi mới bán)" : "Active (bán ngay)"}
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>
            </div>
          </section>

          <section className="stack" aria-labelledby="h-review" style={{ gap: 12 }}>
            <div className="card-head">
              <h2 id="h-review"><span className="step-no">2.</span> Xem lại {sel.list.length} sản phẩm</h2>
              <span className="small muted" aria-live="polite">
                {!ready
                  ? "Chọn store để kiểm tra"
                  : loadingCount
                    ? `Đang kiểm tra ${sel.list.length - loadingCount}/${sel.list.length}…`
                    : [
                        `${chosen.length} sẽ đăng`,
                        needTplRows.length ? `${needTplRows.length} cần chọn template` : null,
                        unsureRows.length ? `${unsureRows.length} cần xác nhận template` : null,
                        `${errorRows.length} lỗi`,
                        `${dupRows.length} đã đăng trước đó`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
              </span>
            </div>
            <DataTable label="Sản phẩm trong lô" columns={columns} rows={rows} rowKey={(r) => r.key} rowStyle={(r) => (r.on || r.loading ? undefined : { background: "var(--bg)" })} />
            {(needTplRows.length > 0 || unsureRows.length > 0) && (
              <p className="small muted">
                Dòng “Chọn template”: không template nào khớp đủ, chọn ở cột Template. Dòng “Tick để xác nhận”: template gợi ý chưa chắc chắn (xem lý do khi rê chuột), kiểm tra rồi tick để đăng.
              </p>
            )}
            {dupRows.length > 0 && (
              <p className="small muted">Sản phẩm đã đăng lên store đã chọn được bỏ tick sẵn để tránh trùng; tick lại nếu cố ý đăng thêm (ví dụ theo template khác).</p>
            )}
            {issueRows.length > 0 && (
              <details className="card small" open={errorRows.length > 0}>
                <summary>Chi tiết kiểm tra ({issueRows.length} sản phẩm)</summary>
                <ul className="bulk-issues">
                  {issueRows.map((r) => (
                    <li key={r.key}>
                      <strong>{titles[r.key] ?? r.data?.title ?? r.item.title}</strong>
                      <ul>
                        {r.r?.error && <li className="error">{r.r.error}</li>}
                        {r.data && (r.needTemplate || r.unsure) && <li className="warning">{r.data.suggestion.summary}</li>}
                        {r.data?.checks.map((c) => <li key={c.id} className={c.level}>{c.message}</li>)}
                        {r.data?.tiktokUnmatched.map((o) => <li key={o.name} className="muted">Template không có {o.name}: {o.values.slice(0, 6).join(", ")}{o.values.length > 6 ? "…" : ""}</li>)}
                      </ul>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>

          {submitError && <div role="alert" className="alert alert-danger">{submitError}</div>}
          <div className="bulk-bar" role="region" aria-label="Đăng lô">
            <span className="small">
              {chosen.length} sản phẩm × {selectedStores.length || 0} store · {cfg.status === "DRAFT" ? "Draft" : "Active"}
              {!ready ? <span className="muted"> · chọn store để kiểm tra</span> : loadingCount > 0 && <span className="muted"> · chờ kiểm tra xong</span>}
            </span>
            <button type="button" className="btn btn-primary" disabled={!canSubmit} onClick={() => void submit()}>
              {submitting ? "Đang tạo lô…" : `Đăng ${chosen.length} sản phẩm`}
            </button>
          </div>
        </>
      )}
    </>
  );
}
