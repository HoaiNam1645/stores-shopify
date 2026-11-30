"use client";

import { CONFIDENCE, type TemplateSuggestion } from "@/lib/ideas";

/**
 * Kết quả tự nhận diện template cho sản phẩm TikTok: template đã chọn, độ chắc chắn, lý do,
 * các template khác để đổi nhanh. Gợi ý chưa chắc thì người đăng phải bấm xác nhận.
 */
export function TemplateSuggestBox({
  suggestion,
  error,
  templateId,
  confirmed,
  disabled,
  onPick,
  onConfirm,
}: {
  suggestion: TemplateSuggestion | null;
  error: string | null;
  templateId: string;
  confirmed: boolean;
  disabled: boolean;
  onPick: (templateId: string) => void;
  onConfirm: () => void;
}) {
  if (error) return <p className="small text-danger" role="alert">Không tự nhận diện được template: {error}. Chọn template tay.</p>;
  if (!suggestion) return <p className="small muted" aria-live="polite">Đang nhận diện template…</p>;

  const picked = suggestion.templateId === templateId;
  const c = CONFIDENCE[suggestion.confidence];
  const current = suggestion.candidates.find((x) => x.templateId === templateId);
  const others = suggestion.candidates.filter((x) => x.templateId !== templateId).slice(0, 3);
  const needConfirm = picked && suggestion.confidence === "medium" && !confirmed;

  return (
    <div className={`tpl-suggest ${needConfirm ? "warn" : ""}`} role="region" aria-label="Tự nhận diện template" aria-live="polite">
      <div className="row" style={{ gap: 8, alignItems: "baseline" }}>
        {picked || !templateId ? (
          <span className={`chip ${confirmed && picked && suggestion.confidence === "medium" ? "chip-success" : c.chip}`}>
            {confirmed && picked && suggestion.confidence === "medium" ? "Đã xác nhận" : c.label}
          </span>
        ) : (
          <span className="chip chip-neutral">Bạn đã chọn tay</span>
        )}
        <span className="small">{picked || !templateId ? suggestion.summary : current ? `Khớp ${current.covered}/${current.total} biến thể TikTok.` : "Template này không khớp option nào của sản phẩm TikTok."}</span>
      </div>
      {current && current.blockers.length > 0 && (
        <ul className="tpl-suggest-why">
          {current.blockers.map((b) => <li key={b}>{b}</li>)}
        </ul>
      )}
      {needConfirm && (
        <button type="button" className="btn btn-sm" disabled={disabled} onClick={onConfirm}>
          Đúng template này
        </button>
      )}
      {others.length > 0 && (
        <div className="row" style={{ gap: 6 }}>
          <span className="xs muted">Khác:</span>
          {others.map((o) => (
            <button key={o.templateId} type="button" className="btn btn-sm" disabled={disabled} title={[...o.reasons, ...o.blockers].join("\n")} onClick={() => onPick(o.templateId)}>
              {o.code} · {o.covered}/{o.total}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
