"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { KeywordHits } from "@/components/keyword-hits";
import { api, ApiError } from "@/lib/api";
import { NO_RULE, type IdeaMatch, type IdeaPrepare, type PriceRule, type PriceSource, type TemplateSuggestion } from "@/lib/ideas";
import { priceRange, type Check, type ListingInput, type ListingView, type Preview, type PublishStatus, type VariantChoice } from "@/lib/listing-types";
import type { Store } from "@/lib/types";
import { IdeaSource, MatchReport } from "./idea-source";
import { CollectionPicker } from "@/components/collection-picker";
import { InventoryControl } from "./inventory-control";
import { ImagesSection, type ImageItem } from "./images-section";
import { OptionsPrices } from "./options-prices";
import { StorefrontCard, StorefrontDialog } from "./storefront-preview";
import { PriceSourceControl } from "./price-source";
import { TemplateSuggestBox } from "./template-suggest";
import { BRAND } from "@/lib/brand";

interface TemplateItem {
  id: string;
  name: string;
  code: string;
  kind: string;
  variantCount: number;
  errorCount: number;
}

const AREA_ANCHOR: Record<string, string> = {
  title: "sec-basic",
  keywords: "sec-basic",
  template: "sec-basic",
  images: "sec-images",
  variants: "sec-options",
  stores: "sec-stores",
};

const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

function htmlToText(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

function CheckIcon({ level }: { level: Check["level"] }) {
  const map = { ok: ["✓", "Đạt"], warning: ["!", "Cảnh báo"], error: ["✕", "Lỗi"] } as const;
  return <span className={`check-icon ${level}`} role="img" aria-label={map[level][1]}>{map[level][0]}</span>;
}

/** Khớp lại TikTok chỉ thay giá và biến thể tắt; số lượng kho người đăng đã nhập được giữ. */
function withQuantities(next: Omit<VariantChoice, "quantity">[], prev: VariantChoice[]): VariantChoice[] {
  const qty = new Map(prev.filter((v) => (v.quantity ?? null) !== null).map((v) => [v.key, v.quantity]));
  const merged = next.map((v) => ({ ...v, quantity: qty.get(v.key) ?? null }));
  const have = new Set(next.map((v) => v.key));
  return [...merged, ...[...qty].filter(([key]) => !have.has(key)).map(([key, quantity]) => ({ key, price: null, compareAtPrice: null, disabled: false, quantity }))];
}

/** So hai quy tắc giá theo giá trị (không phụ thuộc thứ tự trường JSON server trả về). */
const ruleSig = (r: PriceRule | null | undefined) =>
  r ? [r.mode, r.value, r.round99, r.compare?.mode ?? "multiply", r.compare?.factor ?? 1.3].join("|") : "";

export function PublishForm({ listing, initialTemplateId, idea }: { listing?: ListingView; initialTemplateId?: string; idea?: { storeId: number; productId: string } }) {
  const router = useRouter();
  const editing = !!listing;
  const [templates, setTemplates] = useState<TemplateItem[] | null>(null);
  const [stores, setStores] = useState<Store[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [input, setInput] = useState<Omit<ListingInput, "images">>(() =>
    listing
      ? {
          templateId: listing.input.templateId,
          title: listing.input.title,
          status: listing.input.status,
          storeIds: listing.input.storeIds,
          excluded: listing.input.excluded,
          variants: listing.input.variants,
          descriptionHtml: listing.input.descriptionHtml ?? null,
          source: listing.source,
          reviews: listing.input.reviews ?? null,
          inventory: listing.input.inventory ?? null,
          collections: listing.input.collections ?? null,
          restock: false,
        }
      : { templateId: initialTemplateId ?? "", title: "", status: "ACTIVE", storeIds: [], excluded: {}, variants: [], descriptionHtml: null, source: null, reviews: null, inventory: null, collections: null, restock: false },
  );
  const [images, setImages] = useState<ImageItem[]>(() => (listing?.images ?? []).filter((i) => i.upload).map((i) => ({ uploadId: i.uploadId, alt: i.alt, optionKey: i.optionKey, optionValue: i.optionValue, upload: i.upload! })));
  const [statusTouched, setStatusTouched] = useState(editing);
  const [uploadingImages, setUploadingImages] = useState(false);
  const [dirty, setDirty] = useState(false);

  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [remote, setRemote] = useState<{ key: string; checks: Check[] } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string[] | null>(null);
  const [storefrontOpen, setStorefrontOpen] = useState(false);
  const seq = useRef(0);

  // Đăng từ Ideas: điền sẵn tên, mô tả, ảnh (server tải ảnh TikTok về Macor), rồi khớp option với template.
  const [prep, setPrep] = useState<IdeaPrepare | null>(null);
  const [prepError, setPrepError] = useState<string | null>(null);
  const [match, setMatch] = useState<IdeaMatch | null>(null);
  const [matchFail, setMatchFail] = useState<{ templateId: string; message: string } | null>(null);
  const tiktokValueOf = useRef<Record<string, string>>({});
  // Đăng từ Ideas mà chưa chỉ định template: tự nhận diện (không chọn bừa template đầu danh sách).
  const autoTemplate = !!idea && !editing && !initialTemplateId;
  const [suggest, setSuggest] = useState<TemplateSuggestion | null>(null);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const [tplConfirmed, setTplConfirmed] = useState(false);
  // Giá khi đăng từ Ideas: mặc định giá TikTok từng biến thể. Đổi thì khớp lại (chờ gõ xong số điều chỉnh).
  const [priceSource, setPriceSource] = useState<PriceSource>("TIKTOK");
  const [priceRule, setPriceRule] = useState<PriceRule>(NO_RULE);
  const [ruleKey, setRuleKey] = useState(JSON.stringify(NO_RULE));
  useEffect(() => {
    const t = setTimeout(() => setRuleKey(JSON.stringify(priceRule)), 400);
    return () => clearTimeout(t);
  }, [priceRule]);
  const preparing = !!idea && !prep && !prepError;

  useEffect(() => {
    if (!idea) return;
    let alive = true;
    api<IdeaPrepare>(`/ideas/products/${idea.storeId}/${idea.productId}/prepare`, { method: "POST" })
      .then((p) => {
        if (!alive) return;
        tiktokValueOf.current = Object.fromEntries(p.images.filter((i) => i.tiktokValue).map((i) => [i.upload.id, i.tiktokValue!]));
        setPrep(p);
        setInput((prev) => ({
          ...prev,
          title: prev.title || p.title,
          descriptionHtml: p.descriptionHtml || null,
          source: p.source,
          reviews: p.reviewSource
            ? { enabled: true, sourceProductId: p.reviewSource.productId, sourceTitle: p.reviewSource.title, available: p.reviewSource.available }
            : null,
        }));
        setImages((prev) => (prev.length ? prev : p.images.map((i) => ({ uploadId: i.upload.id, upload: i.upload, alt: "", optionKey: null, optionValue: null }))));
      })
      .catch((err) => alive && setPrepError(errText(err, "Không lấy được dữ liệu sản phẩm TikTok")));
    return () => {
      alive = false;
    };
  }, [idea]);

  useEffect(() => {
    if (!autoTemplate || !idea) return;
    let alive = true;
    api<TemplateSuggestion>(`/ideas/products/${idea.storeId}/${idea.productId}/suggest`)
      .then((sg) => {
        if (!alive) return;
        setSuggest(sg);
        // Người đăng đã tự chọn trong lúc chờ thì giữ lựa chọn đó.
        setInput((prev) => (prev.templateId || !sg.templateId ? prev : { ...prev, templateId: sg.templateId }));
      })
      .catch((err) => alive && setSuggestError(errText(err, "lỗi máy chủ")));
    return () => {
      alive = false;
    };
  }, [autoTemplate, idea]);

  // Mỗi lần đổi template: khớp lại option TikTok, thay lựa chọn biến thể và gán ảnh theo màu.
  const ideaKey = idea ? `${idea.storeId}/${idea.productId}` : null;
  useEffect(() => {
    if (!ideaKey || !prep || !input.templateId) return;
    let alive = true;
    const templateId = input.templateId;
    api<IdeaMatch>(`/ideas/products/${ideaKey}/match`, { body: { templateId: input.templateId, priceSource, priceRule: JSON.parse(ruleKey) as PriceRule } })
      .then((m) => {
        if (!alive) return;
        setMatch(m);
        setInput((prev) => (prev.templateId === m.templateId ? { ...prev, excluded: m.excluded, variants: withQuantities(m.variants, prev.variants) } : prev));
        setImages((prev) =>
          prev.map((i) => {
            const tv = tiktokValueOf.current[i.uploadId];
            const hit = tv ? m.imageOptions[tv] : undefined;
            return hit ? { ...i, optionKey: hit.optionKey, optionValue: hit.optionValue } : i;
          }),
        );
      })
      .catch((err) => alive && setMatchFail({ templateId, message: errText(err, "Không khớp được option với template") }));
    return () => {
      alive = false;
    };
  }, [ideaKey, prep, input.templateId, priceSource, ruleKey]);

  // Template và store được dùng.
  useEffect(() => {
    Promise.all([api<{ templates: TemplateItem[] }>("/templates"), api<{ stores: Store[] }>("/stores")])
      .then(([t, s]) => {
        setTemplates(t.templates);
        setStores(s.stores);
        setInput((prev) => {
          const next = { ...prev };
          if (!next.templateId && t.templates[0] && !autoTemplate) next.templateId = t.templates[0].id;
          const connected = s.stores.filter((x) => x.status === "CONNECTED");
          if (!editing && next.storeIds.length === 0 && connected.length === 1) next.storeIds = [connected[0]!.id];
          return next;
        });
      })
      .catch((err) => setLoadError(errText(err, "Không tải được template và store")));
  }, [editing, autoTemplate]);

  const body = useMemo(() => ({ ...input, images: images.map((i) => ({ uploadId: i.uploadId, alt: i.alt, optionKey: i.optionKey, optionValue: i.optionValue })) }), [input, images]);

  // Xem trước + kiểm tra: gọi lại sau mỗi thay đổi (chờ 350 ms ngừng gõ).
  useEffect(() => {
    if (!body.templateId) return;
    const my = ++seq.current;
    const timer = setTimeout(() => {
      api<Preview>("/listings/preview", { body: { ...body, listingId: listing?.id ?? null } })
        .then((p) => {
          if (my !== seq.current) return;
          setPreview(p);
          setPreviewError(null);
          if (!statusTouched) setInput((prev) => (prev.status === p.defaultStatus ? prev : { ...prev, status: p.defaultStatus }));
        })
        .catch((err) => my === seq.current && setPreviewError(errText(err, "Không xem trước được")));
    }, 350);
    return () => clearTimeout(timer);
  }, [body, listing?.id, statusTouched]);

  // Kiểm tra trên Shopify (collection, theme template, handle): chậm hơn, chỉ khi đổi store/handle.
  const handle = preview?.content.handle ?? "";
  const remoteKey = `${input.templateId}|${input.storeIds.join(",")}|${handle}|${input.collections?.join(",") ?? "-"}`;
  useEffect(() => {
    if (!input.templateId || input.storeIds.length === 0) return;
    const timer = setTimeout(() => {
      api<{ checks: Check[] }>("/listings/store-checks", { body: { templateId: input.templateId, listingId: listing?.id ?? null, storeIds: input.storeIds, handle, collections: input.collections } })
        .then((r) => setRemote({ key: remoteKey, checks: r.checks }))
        .catch(() => setRemote({ key: remoteKey, checks: [] }));
    }, 900);
    return () => clearTimeout(timer);
  }, [remoteKey, input.templateId, input.storeIds, input.collections, handle, listing?.id]);

  // Cảnh báo khi rời trang mà chưa đăng.
  useEffect(() => {
    if (!dirty || submitting) return;
    const onBefore = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBefore);
    return () => window.removeEventListener("beforeunload", onBefore);
  }, [dirty, submitting]);

  function patch(p: Partial<Omit<ListingInput, "images">>) {
    setInput((prev) => ({ ...prev, ...p }));
    setDirty(true);
  }

  function changeImages(next: ImageItem[] | ((prev: ImageItem[]) => ImageItem[])) {
    setImages(next);
    setDirty(true);
  }

  function toggleValue(optionKey: string, value: string) {
    const cur = input.excluded[optionKey] ?? [];
    const next = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
    const excluded = { ...input.excluded, [optionKey]: next };
    if (!next.length) delete excluded[optionKey];
    patch({ excluded });
  }

  function variantPatch(list: VariantChoice[], key: string, p: Partial<Omit<VariantChoice, "key">>): VariantChoice[] {
    const cur = list.find((c) => c.key === key) ?? { key, price: null, compareAtPrice: null, disabled: false, quantity: null };
    const next = { ...cur, ...p };
    const rest = list.filter((c) => c.key !== key);
    return next.price === null && next.compareAtPrice === null && next.quantity === null && !next.disabled ? rest : [...rest, next];
  }

  const connectedIds = new Set((stores ?? []).filter((s) => s.status === "CONNECTED").map((s) => s.id));
  const selectedStores = (stores ?? []).filter((s) => input.storeIds.includes(s.id));
  const pickerStores = (selectedStores.length ? selectedStores : (stores ?? [])).filter((s) => s.status === "CONNECTED");
  const remoteChecks = remote?.key === remoteKey ? remote.checks : [];
  const checks = [...(preview?.checks ?? []), ...remoteChecks];
  const errors = checks.filter((c) => c.level === "error");
  const warnings = checks.filter((c) => c.level === "warning");
  const ordered = [...errors, ...warnings, ...checks.filter((c) => c.level === "ok")];
  const storeCount = input.storeIds.length;
  const matchError = matchFail?.templateId === input.templateId ? matchFail.message : null;
  // Đang khớp lại: đổi template, đổi nguồn giá hoặc quy tắc (kể cả lúc còn chờ gõ xong số điều chỉnh).
  const matchStale =
    match?.templateId !== input.templateId || match.priceSource !== priceSource || ruleSig(match.priceRule) !== ruleSig(JSON.parse(ruleKey) as PriceRule) || ruleKey !== JSON.stringify(priceRule);
  const matching = !!idea && !!prep && !!input.templateId && !matchError && matchStale;
  // Gợi ý chưa chắc chắn: phải bấm "Đúng template này" (hoặc tự chọn template) mới đăng được.
  const needConfirm = autoTemplate && suggest?.confidence === "medium" && input.templateId === suggest.templateId && !tplConfirmed;
  const canSubmit = !!preview && errors.length === 0 && !uploadingImages && !preparing && !matching && !needConfirm && !submitting && storeCount > 0;

  function chooseTemplate(id: string) {
    // Chọn lại đúng template đang dùng: giữ nguyên lựa chọn (không xoá kết quả khớp TikTok).
    if (id === input.templateId) return;
    setTplConfirmed(true);
    setPreview(null);
    setStatusTouched(false);
    patch({ templateId: id, excluded: {}, variants: [], inventory: null, collections: null });
    setImages((prev) => prev.map((i) => ({ ...i, optionKey: null, optionValue: null })));
  }
  // Mô tả riêng có sẵn để chọn: từ TikTok (đăng từ Ideas) hoặc đã lưu ở lượt đăng.
  const ownDescription = prep?.descriptionHtml || listing?.input.descriptionHtml || "";
  const template = templates?.find((t) => t.id === input.templateId);
  const currency = [...new Set(selectedStores.map((s) => s.currency).filter(Boolean))].join(" / ");
  const storeCurrency = selectedStores[0]?.currency || "USD";

  async function submit() {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const r = editing
        ? await api<{ listing: ListingView }>(`/listings/${listing!.id}`, { method: "PUT", body })
        : await api<{ listing: ListingView }>("/listings", { body });
      setDirty(false);
      router.push(`/publish/${r.listing.id}`);
    } catch (err) {
      setSubmitError(err instanceof ApiError ? err.message.split(". ").filter(Boolean) : ["Không đăng được, thử lại"]);
      setSubmitting(false);
    }
  }

  if (loadError) return <div role="alert" className="alert alert-danger">{loadError}</div>;
  if (templates && templates.length === 0) {
    return (
      <div className="card empty">
        <div className="title">Chưa có template nào để đăng</div>
        <p className="muted">Admin cần tạo template sản phẩm trước.</p>
      </div>
    );
  }

  const disabled = submitting;
  const desc = preview ? htmlToText(preview.content.descriptionHtml) : "";

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{editing ? "Sửa sản phẩm" : "Đăng sản phẩm"}</h1>
          <p className="sub">
            {editing
              ? `${listing!.title} · mã ${listing!.productCode} · đăng lần đầu ${new Date(listing!.createdAt).toLocaleString("vi-VN")}`
              : "Chọn template, nhập tên, thêm ảnh rồi đăng lên một hoặc nhiều store."}
          </p>
        </div>
      </div>

      {idea && <IdeaSource idea={idea} prep={prep} error={prepError} />}

      {editing && (
        <div role="note" className="alert alert-info">
          Lưu sẽ cập nhật sản phẩm đã đăng ở {listing!.targets.map((t) => t.storeName).join(", ")} (không tạo bản mới). Giá trị bị tắt sẽ bị xoá khỏi store. Không đổi được template.
          {listing!.templateLatestVersion !== null && listing!.templateLatestVersion > listing!.templateVersion &&
            ` Template đã có bản mới (v${listing!.templateLatestVersion}); sản phẩm này vẫn dùng bản v${listing!.templateVersion} lúc đăng.`}
        </div>
      )}

      <div className="editor publish">
        <div className="editor-main">
          <section className="card" id="sec-basic" aria-labelledby="h-basic">
            <h2 id="h-basic"><span className="step-no">1.</span> Template và tên</h2>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="p-tpl">Template</label>
                <select
                  id="p-tpl"
                  className="input"
                  value={input.templateId}
                  disabled={editing || disabled || !templates}
                  onChange={(e) => chooseTemplate(e.target.value)}
                >
                  {!input.templateId && <option value="" disabled>{autoTemplate && !suggest && !suggestError ? "Đang nhận diện…" : "— Chọn template —"}</option>}
                  {editing && <option value={input.templateId}>{listing!.templateName}</option>}
                  {(templates ?? []).map((t) => (
                    <option key={t.id} value={t.id} disabled={t.errorCount > 0}>
                      {t.name} ({t.code}){t.kind ? ` · ${t.kind}` : ""}{t.errorCount ? " · đang lỗi" : ""}
                    </option>
                  ))}
                </select>
                {autoTemplate && (
                  <TemplateSuggestBox
                    suggestion={suggest}
                    error={suggestError}
                    templateId={input.templateId}
                    confirmed={tplConfirmed}
                    disabled={disabled}
                    onPick={chooseTemplate}
                    onConfirm={() => setTplConfirmed(true)}
                  />
                )}
                {preview && <span className="hint">Mã sản phẩm {editing ? "" : "sẽ là "}<strong className="mono">{preview.productCode}</strong> · SKU ví dụ <span className="mono">{preview.variants.find((v) => !v.disabled)?.sku ?? "—"}</span></span>}
              </div>
              <div className="field">
                <label htmlFor="p-title">Tên sản phẩm</label>
                <input id="p-title" className="input" value={input.title} maxLength={255} disabled={disabled} onChange={(e) => patch({ title: e.target.value })} placeholder={template?.kind ? `Ví dụ: ${template.kind} in tên riêng – Mẫu Gia đình` : "Tên hiển thị trên store"} />
                <span className="hint">{input.title.length}/255 · Handle: <span className="mono">{handle || "—"}</span></span>
              </div>
            </div>
            {ownDescription && (
              <fieldset className="plain-fieldset" disabled={disabled}>
                <legend className="label">Mô tả</legend>
                <div className="grid-2">
                  <label className="radio-card">
                    <input type="radio" name="p-desc" checked={input.descriptionHtml !== null} onChange={() => patch({ descriptionHtml: ownDescription })} />
                    <span>
                      <strong>{prep ? "Mô tả từ sản phẩm gốc" : "Mô tả riêng đã lưu"}</strong>
                      <span className="xs muted">{htmlToText(ownDescription).slice(0, 140) || "—"}{htmlToText(ownDescription).length > 140 ? "…" : ""}</span>
                    </span>
                  </label>
                  <label className="radio-card">
                    <input type="radio" name="p-desc" checked={input.descriptionHtml === null} onChange={() => patch({ descriptionHtml: null })} />
                    <span>
                      <strong>Mô tả của template</strong>
                      <span className="xs muted">Dùng mô tả đã soạn trong template {template?.name ?? ""}</span>
                    </span>
                  </label>
                </div>
              </fieldset>
            )}
            {idea && (
              <fieldset className="plain-fieldset" disabled={disabled || !prep?.reviewSource}>
                <legend className="label">Đánh giá tự động</legend>
                {!prep ? (
                  <p className="muted small">Đang tìm sản phẩm tương đồng có review…</p>
                ) : prep.reviewSource ? (
                  <label className="radio-card">
                    <input
                      type="checkbox"
                      checked={input.reviews?.enabled ?? false}
                      onChange={(e) => input.reviews && patch({ reviews: { ...input.reviews, enabled: e.target.checked } })}
                    />
                    <span>
                      <strong>Gắn {Math.min(10, prep.reviewSource.available)} review phù hợp</strong>
                      <span className="xs muted" title={prep.reviewSource.title}>
                        Nguồn tương đồng: {prep.reviewSource.title} · tìm theo “{prep.reviewSource.query}”
                      </span>
                    </span>
                  </label>
                ) : (
                  <div className="alert alert-warning small">Chưa tìm được sản phẩm cùng loại có nội dung review. Sản phẩm vẫn đăng được nhưng không gắn review.</div>
                )}
              </fieldset>
            )}
          </section>

          <section className="card" id="sec-images" aria-labelledby="h-images">
            <div className="card-head">
              <h2 id="h-images"><span className="step-no">2.</span> Ảnh</h2>
              <span className="xs muted">Kéo để đổi thứ tự · ảnh đầu là ảnh chính · gán ảnh cho màu để khách chọn màu thấy đúng ảnh</span>
            </div>
            {preparing && <p className="muted small" role="status">Đang tải ảnh từ TikTok về {BRAND}…</p>}
            <ImagesSection images={images} onChange={changeImages} options={preview?.options ?? []} disabled={disabled} onBusyChange={setUploadingImages} />
          </section>

          <section className="card" id="sec-options" aria-labelledby="h-options">
            <h2 id="h-options"><span className="step-no">3.</span> Option, giá và kho</h2>
            {idea && prep && (
              <PriceSourceControl
                source={priceSource}
                rule={priceRule}
                disabled={disabled}
                onChange={(src, rule) => {
                  setPriceSource(src);
                  setPriceRule(rule);
                }}
              />
            )}
            {idea && prep && <MatchReport match={!matchStale ? match : null} error={matchError} />}
            {preview && (
              <InventoryControl
                value={input.inventory}
                template={preview.inventory.template}
                editing={editing}
                restock={input.restock}
                disabled={disabled}
                onChange={(inventory) => patch({ inventory })}
                onRestock={(restock) => patch({ restock })}
              />
            )}
            {preview ? (
              <OptionsPrices
                preview={preview}
                excluded={input.excluded}
                choices={input.variants}
                disabled={disabled}
                onToggleValue={toggleValue}
                onVariant={(key, p) => patch({ variants: variantPatch(input.variants, key, p) })}
                onBulk={(keys, p) => patch({ variants: keys.reduce((list, key) => variantPatch(list, key, p), input.variants) })}
                onReset={() => patch({ variants: input.variants.filter((v) => v.disabled).map((v) => ({ ...v, price: null, compareAtPrice: null, quantity: null })) })}
              />
            ) : (
              <p className="muted">{previewError ?? "Đang tính biến thể…"}</p>
            )}
          </section>

          <section className="card" id="sec-stores" aria-labelledby="h-stores">
            <h2 id="h-stores"><span className="step-no">4.</span> Store và trạng thái</h2>
            <div className="grid-2" style={{ alignItems: "start" }}>
              <fieldset className="plain-fieldset" disabled={disabled}>
                <legend className="label">Đăng lên</legend>
                {stores === null ? (
                  <p className="muted small">Đang tải…</p>
                ) : stores.length === 0 ? (
                  <p className="small muted">Bạn chưa được cấp store nào. Liên hệ Admin.</p>
                ) : (
                  <div className="stack" style={{ gap: 8 }}>
                    {stores.map((s) => {
                      const ok = connectedIds.has(s.id);
                      const locked = editing && listing!.targets.some((t) => t.storeId === s.id);
                      return (
                        <label key={s.id} className="check">
                          <input
                            type="checkbox"
                            checked={input.storeIds.includes(s.id)}
                            disabled={!ok || locked}
                            onChange={(e) => patch({ storeIds: e.target.checked ? [...input.storeIds, s.id] : input.storeIds.filter((x) => x !== s.id) })}
                          />
                          <span>
                            {s.name} <span className="muted small">· {ok ? s.currency ?? "—" : "mất kết nối, liên hệ Admin"}{locked ? " · đã đăng" : ""}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </fieldset>
              <fieldset className="plain-fieldset" disabled={disabled}>
                <legend className="label">Trạng thái</legend>
                <div className="stack" style={{ gap: 8 }}>
                  {(["DRAFT", "ACTIVE"] as PublishStatus[]).map((st) => (
                    <label key={st} className="radio-card">
                      <input type="radio" name="p-status" checked={input.status === st} onChange={() => { setStatusTouched(true); patch({ status: st }); }} />
                      <span>
                        <strong>{st === "DRAFT" ? "Draft" : "Active"}</strong>
                        <span className="xs muted">{st === "DRAFT" ? "Tạo sản phẩm, chưa hiện cho khách" : "Hiện trên Online Store ngay"}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
            <div className="field">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <label htmlFor="p-col">Collection</label>
                {input.collections !== null && (
                  <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => patch({ collections: null })}>Theo template</button>
                )}
              </div>
              <CollectionPicker
                id="p-col"
                value={input.collections ?? preview?.collections.template ?? []}
                onChange={(collections) => patch({ collections })}
                stores={pickerStores}
                disabled={disabled || !preview}
              />
              <span className="hint">
                {input.collections === null ? "Đang theo template." : "Đã chọn riêng cho sản phẩm này."}
                {editing && " Bỏ chọn thì gỡ sản phẩm khỏi collection đã gắn từ đây; collection bạn tự thêm trên Shopify được giữ nguyên."}
              </span>
            </div>
          </section>
        </div>

        <aside className="editor-aside">
          <section className="card" aria-labelledby="h-sum" style={{ gap: 12 }}>
            <h2 id="h-sum">Xem trước</h2>
            {preview && <StorefrontCard preview={preview} images={images} title={input.title} currency={storeCurrency} onOpen={() => setStorefrontOpen(true)} />}
            <dl className="dl">
              <div><dt>Biến thể</dt><dd><strong>{preview?.summary.variantCount ?? "—"}</strong></dd></div>
              <div><dt>Giá{currency ? ` (${currency})` : ""}</dt><dd>{preview ? priceRange(preview.summary.priceMin, preview.summary.priceMax) : "—"}</dd></div>
              <div style={{ gridColumn: "1 / -1" }}><dt>Option</dt><dd className="small">{preview?.summary.options.map((o) => `${o.name}: ${o.values.length}`).join(" · ") || "—"}</dd></div>
              {preview?.inventory.track && <div style={{ gridColumn: "1 / -1" }}><dt>Kho</dt><dd className="small">{preview.inventory.total.toLocaleString("vi-VN")} sản phẩm{preview.inventory.oversell ? ", vẫn bán khi hết" : ""}</dd></div>}
              <div style={{ gridColumn: "1 / -1" }}><dt>Store</dt><dd className="small">{selectedStores.map((s) => s.name).join(", ") || "Chưa chọn"}</dd></div>
            </dl>
            {preview && (
              <div className="seo-preview" aria-label="Xem trước trên Google">
                <span className="xs muted">{selectedStores[0]?.domain ?? "store.myshopify.com"} › products › {handle || "…"}</span>
                <span className="seo-title">{preview.content.seoTitle || input.title || "Tên sản phẩm"}</span>
                <span className="xs">{(preview.content.seoDescription || desc).slice(0, 160)}</span>
              </div>
            )}
            {desc && (
              <details className="small">
                <summary>Mô tả ({desc.length} ký tự)</summary>
                <p className="muted" style={{ marginTop: 6 }}>{desc.slice(0, 600)}{desc.length > 600 ? "…" : ""}</p>
              </details>
            )}
          </section>

          <section className="card" aria-labelledby="h-chk" style={{ gap: 10 }}>
            <div className="card-head">
              <h2 id="h-chk">Kiểm tra trước khi đăng</h2>
              <span className={`chip ${errors.length ? "chip-danger" : warnings.length ? "chip-warning" : "chip-success"}`}>
                {errors.length} lỗi · {warnings.length} cảnh báo
              </span>
            </div>
            {previewError && <p role="alert" className="small" style={{ color: "var(--danger)" }}>{previewError}</p>}
            <ul className="check-list" aria-live="polite">
              {ordered.map((c) => (
                <li key={c.id} className={c.level}>
                  <CheckIcon level={c.level} />
                  {c.level === "ok" ? <span>{c.message}</span> : <a href={`#${AREA_ANCHOR[c.area] ?? "sec-basic"}`}>{c.message}</a>}
                </li>
              ))}
            </ul>
            {preview && preview.keywordHits.length > 0 && (
              <details className="small" open={preview.keywordHits.some((h) => h.level === "BLOCK")}>
                <summary>Chỗ khớp từ khoá cấm ({preview.keywordHits.length})</summary>
                <div style={{ marginTop: 8 }}><KeywordHits hits={preview.keywordHits} /></div>
              </details>
            )}
          </section>

          {submitError && (
            <div role="alert" className="alert alert-danger" style={{ flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
              {submitError.map((m, i) => <span key={i}>{m}</span>)}
            </div>
          )}
          <button type="button" className="btn btn-primary publish-btn" onClick={() => void submit()} disabled={!canSubmit}>
            {submitting ? "Đang gửi…" : `${editing ? "Cập nhật" : "Đăng lên"} ${storeCount || ""} store`.replace("  ", " ")}
          </button>
          <p className="xs muted" style={{ textAlign: "center" }}>
            {!input.templateId
              ? "Chọn template"
              : needConfirm
                ? "Xác nhận template trước khi đăng"
              : uploadingImages || preparing
              ? "Chờ ảnh tải xong"
              : matching
                ? "Đang khớp option với TikTok"
              : errors.length
                ? `Sửa ${errors.length} lỗi để đăng`
                : storeCount === 0
                  ? "Chọn ít nhất một store"
                  : warnings.length
                    ? "Cảnh báo không chặn đăng"
                    : "Sẵn sàng đăng"}
          </p>
          {editing && <Link href={`/publish/${listing!.id}`} className="btn" style={{ justifyContent: "center" }}>Huỷ sửa</Link>}
        </aside>
      </div>
      {preview && (
        <StorefrontDialog
          open={storefrontOpen}
          onClose={() => setStorefrontOpen(false)}
          preview={preview}
          images={images}
          title={input.title}
          storeName={selectedStores[0]?.shopName || selectedStores[0]?.name || "Your Store"}
          domain={selectedStores[0]?.domain ?? "store.myshopify.com"}
          currency={storeCurrency}
        />
      )}
    </>
  );
}
