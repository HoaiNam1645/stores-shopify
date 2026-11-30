"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Preview, PreviewVariant } from "@/lib/listing-types";
import type { PersonalizationField } from "@/lib/template-types";
import type { ImageItem } from "./images-section";

/**
 * Trang sản phẩm giả lập như khách thấy trên store (theme kiểu Dawn): ảnh, giá, chọn option,
 * form cá nhân hoá, mô tả. Chữ của "store" giữ tiếng Anh (sàn US); ghi chú cho người đăng giữ tiếng Việt.
 */
interface Props {
  preview: Preview;
  images: ImageItem[];
  title: string;
  storeName: string;
  domain: string;
  currency: string;
}

function formatMoney(n: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(n);
  } catch {
    return `$${n.toFixed(2)}`;
  }
}

/** Chọn biến thể theo option như theme Shopify: giá trị không còn biến thể nào thì làm mờ. */
function useVariantPicker(preview: Preview) {
  const active = useMemo(() => preview.variants.filter((v) => !v.disabled), [preview.variants]);
  const options = useMemo(
    () => preview.summary.options.map((o) => ({ ...o, index: preview.options.findIndex((p) => p.key === o.key) })).filter((o) => o.index >= 0),
    [preview.summary.options, preview.options],
  );
  const [picked, setPicked] = useState<Record<string, string>>({});

  const matches = (v: PreviewVariant, sel: Record<string, string>) => options.every((o) => sel[o.key] === undefined || v.values[o.index] === sel[o.key]);
  const valuesOf = (v: PreviewVariant | undefined) => Object.fromEntries(options.map((o) => [o.key, v?.values[o.index] ?? ""]));

  // Lựa chọn cũ không còn hợp lệ (đổi template, tắt biến thể) thì về biến thể đầu tiên.
  const current = active.find((v) => options.length && options.every((o) => v.values[o.index] === picked[o.key])) ?? active[0];
  const selected = valuesOf(current);

  const pick = (key: string, value: string) => {
    const next = { ...selected, [key]: value };
    const exact = active.find((v) => matches(v, next));
    const o = options.find((x) => x.key === key)!;
    setPicked(valuesOf(exact ?? active.find((v) => v.values[o.index] === value)));
  };
  const available = (key: string, value: string) => active.some((v) => matches(v, { ...selected, [key]: value }));

  return { options, current, selected, pick, available };
}

function Field({ f }: { f: PersonalizationField }) {
  const id = `sf-f-${f.id}`;
  const [len, setLen] = useState(0);
  const text = (
    <>
      {f.label}
      {f.required && <span aria-hidden="true"> *</span>}
    </>
  );
  // Nhóm radio và ô tải ảnh không phải control gắn được <label for>, dùng aria-labelledby.
  const label =
    f.type === "radio" || f.type === "image" ? (
      <span id={`${id}-l`} className="sf-label">{text}</span>
    ) : (
      <label htmlFor={id} className="sf-label">{text}</label>
    );
  const common = { id, placeholder: f.placeholder || undefined, required: f.required };
  return (
    <div className="sf-field">
      {f.type === "checkbox" ? (
        <label className="sf-check">
          <input type="checkbox" id={id} /> {f.label}
          {f.required && <span aria-hidden="true"> *</span>}
        </label>
      ) : (
        label
      )}
      {(f.type === "text" || f.type === "number" || f.type === "date") && (
        <input {...common} className="sf-input" type={f.type} maxLength={f.maxLength ?? undefined} min={f.min ?? undefined} max={f.max ?? undefined} onChange={(e) => setLen(e.target.value.length)} />
      )}
      {f.type === "textarea" && <textarea {...common} className="sf-input" rows={3} maxLength={f.maxLength ?? undefined} onChange={(e) => setLen(e.target.value.length)} />}
      {f.type === "select" && (
        <select id={id} className="sf-input" defaultValue="">
          <option value="" disabled>{f.placeholder || "Select an option"}</option>
          {f.choices.map((c) => <option key={c}>{c}</option>)}
        </select>
      )}
      {f.type === "radio" && (
        <div className="sf-pills" role="radiogroup" aria-labelledby={`${id}-l`}>
          {f.choices.map((c, i) => (
            <label key={c} className="sf-pill">
              <input type="radio" name={id} defaultChecked={i === 0} />
              <span>{c}</span>
            </label>
          ))}
        </div>
      )}
      {f.type === "image" && (
        <div className="sf-drop" role="group" aria-labelledby={`${id}-l`}>
          <strong>Upload {f.maxFiles > 1 ? `${f.minFiles === f.maxFiles ? f.maxFiles : `${f.minFiles}–${f.maxFiles}`} photos` : "a photo"}</strong>
          <span>{f.accept.join(", ").toUpperCase()} · up to {f.maxFileMb} MB each</span>
        </div>
      )}
      {(f.helpText || ((f.type === "text" || f.type === "textarea") && f.maxLength)) && (
        <div className="sf-help">
          <span>{f.helpText}</span>
          {(f.type === "text" || f.type === "textarea") && f.maxLength && <span>{len}/{f.maxLength}</span>}
        </div>
      )}
    </div>
  );
}

function ProductPage({ preview, images, title, storeName, currency }: Omit<Props, "domain">) {
  const { options, current, selected, pick, available } = useVariantPicker(preview);
  const [shown, setShown] = useState(0);
  const sf = preview.storefront;
  const swatches = useMemo(() => new Map(preview.options.flatMap((o) => o.values.map((v) => [`${o.key}\u0000${v.value}`, v.swatch] as const))), [preview.options]);

  const choose = (key: string, value: string) => {
    pick(key, value);
    // Ảnh gán cho giá trị option (ví dụ màu) thì nhảy tới ảnh đó, như theme Shopify.
    const i = images.findIndex((img) => img.optionKey === key && img.optionValue === value);
    if (i >= 0) setShown(i);
  };

  const main = images[Math.min(shown, images.length - 1)];
  const price = current?.price ?? 0;
  const compare = current?.compareAtPrice ?? null;
  const onSale = compare !== null && compare > price;
  const fields = (sf.personalization?.fields ?? []).filter((f) => !f.showWhen || f.showWhen.values.includes(selected[f.showWhen.optionKey] ?? ""));

  return (
    <div className="sf-page">
      <header className="sf-header">
        <span aria-hidden="true">☰</span>
        <strong>{storeName}</strong>
        <span aria-hidden="true">🛒</span>
      </header>

      <div className="sf-product">
        <div className="sf-gallery">
          <div className="sf-main">
            {main ? <img src={main.upload.url} alt={main.alt || title} /> : <span className="sf-noimg">Chưa có ảnh</span>}
            {onSale && <span className="sf-badge">Sale</span>}
          </div>
          {images.length > 1 && (
            <div className="sf-thumbs" role="list" aria-label="Ảnh sản phẩm">
              {images.map((img, i) => (
                <button
                  key={img.uploadId}
                  type="button"
                  role="listitem"
                  className={i === shown ? "on" : undefined}
                  aria-label={`Ảnh ${i + 1}${img.optionValue ? ` (${img.optionValue})` : ""}`}
                  aria-current={i === shown}
                  onClick={() => setShown(i)}
                >
                  <img src={img.upload.url} alt="" />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="sf-info">
          {sf.vendor && <div className="sf-vendor">{sf.vendor}</div>}
          <h1 className="sf-title">{title || "Product title"}</h1>
          <div className="sf-price">
            {onSale && <s>{formatMoney(compare, currency)}</s>}
            <span className={onSale ? "sale" : undefined}>{formatMoney(price, currency)}</span>
            {onSale && <span className="sf-badge inline">Save {Math.round((1 - price / compare) * 100)}%</span>}
          </div>
          {price === 0 && <p className="sf-note">Giá đang là 0. Nhập giá ở mục 3 trước khi đăng.</p>}
          <div className="sf-tax">Shipping calculated at checkout.</div>

          {options.map((o) => (
            <fieldset key={o.key} className="sf-option">
              <legend>
                {o.name}: <span>{selected[o.key]}</span>
              </legend>
              <div className="sf-pills">
                {o.values.map((val) => {
                  const sw = swatches.get(`${o.key}\u0000${val}`);
                  const on = selected[o.key] === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      className={`sf-pill${on ? " on" : ""}${available(o.key, val) ? "" : " na"}`}
                      aria-pressed={on}
                      onClick={() => choose(o.key, val)}
                    >
                      {sw && <i style={{ background: sw }} aria-hidden="true" />}
                      {val}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ))}

          {sf.personalization && (
            <div className="sf-personalize">
              <div className="sf-personalize-title">{sf.personalization.title}</div>
              {fields.map((f) => <Field key={f.id} f={f} />)}
              {fields.length === 0 && <p className="sf-help">Không có trường nào với biến thể này.</p>}
            </div>
          )}

          <div className="sf-qty" aria-label="Quantity">
            <span aria-hidden="true">−</span>
            <span>1</span>
            <span aria-hidden="true">+</span>
          </div>
          <button type="button" className="sf-btn" aria-disabled="true" title="Chỉ xem trước">Add to cart</button>
          <button type="button" className="sf-btn solid" aria-disabled="true" title="Chỉ xem trước">Buy it now</button>
          {current && <div className="sf-sku">SKU: {current.sku}</div>}

          {sf.descriptionHtml ? (
            <div className="sf-desc" dangerouslySetInnerHTML={{ __html: sf.descriptionHtml }} />
          ) : (
            <p className="sf-help">Chưa có mô tả.</p>
          )}
        </div>
      </div>
    </div>
  );
}

/** Thẻ nhỏ ở cột bên: ảnh chính, tên, giá như trên trang danh sách sản phẩm của store. */
export function StorefrontCard({ preview, images, title, currency, onOpen }: { preview: Preview; images: ImageItem[]; title: string; currency: string; onOpen: () => void }) {
  const active = preview.variants.filter((v) => !v.disabled);
  const cheapest = active.reduce<PreviewVariant | null>((m, v) => (!m || v.price < m.price ? v : m), null);
  const compare = cheapest?.compareAtPrice ?? null;
  const onSale = !!cheapest && compare !== null && compare > cheapest.price;
  const varies = preview.summary.priceMin !== preview.summary.priceMax;
  return (
    <button type="button" className="sf-card" onClick={onOpen}>
      <span className="sf-card-img">
        {images[0] ? <img src={images[0].upload.url} alt="" /> : <span className="sf-noimg">Chưa có ảnh</span>}
        {onSale && <span className="sf-badge">Sale</span>}
      </span>
      <span className="sf-card-title">{title || "Tên sản phẩm"}</span>
      <span className="sf-card-price">
        {cheapest ? `${varies ? "From " : ""}${formatMoney(cheapest.price, currency)}` : "—"}
        {onSale && <s>{formatMoney(compare, currency)}</s>}
      </span>
      <span className="sf-card-open">Xem như trên store ↗</span>
    </button>
  );
}

export function StorefrontDialog({ open, onClose, ...props }: Props & { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="modal sf-dialog"
      aria-label="Xem trước trang sản phẩm trên store"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      {open && (
        <>
          <div className="sf-chrome">
            <span className="sf-dots" aria-hidden="true"><i /><i /><i /></span>
            <span className="sf-url">{props.domain}/products/{props.preview.content.handle || "…"}</span>
            <button type="button" className="btn btn-sm" onClick={onClose} autoFocus>Đóng</button>
          </div>
          <div className="sf-scroll">
            <ProductPage {...props} />
          </div>
        </>
      )}
    </dialog>
  );
}
