"use client";

import { LEVEL_LABEL, type KeywordHit } from "@/lib/keywords";

/** Danh sách chỗ khớp từ khoá cấm, tô đậm đúng đoạn vi phạm. Dùng ở trang Từ khoá cấm và form đăng. */
export function KeywordHits({ hits, showField = true }: { hits: KeywordHit[]; showField?: boolean }) {
  return (
    <ul className="kw-hits">
      {hits.map((h, i) => (
        <li key={`${h.keywordId}-${h.field}-${i}`}>
          <span className={`chip ${h.level === "BLOCK" ? "chip-danger" : "chip-warning"}`}>{LEVEL_LABEL[h.level]}</span>
          <span className="kw-hit-body">
            <span>
              <strong>{h.phrase}</strong>
              {showField && <span className="muted"> · {h.label}</span>}
              <span className="muted"> · {h.group}</span>
            </span>
            <span className="kw-excerpt">
              {h.excerpt.slice(0, h.excerptStart)}
              <mark className={h.level === "BLOCK" ? "kw-mark-block" : "kw-mark-warn"}>{h.excerpt.slice(h.excerptStart, h.excerptEnd)}</mark>
              {h.excerpt.slice(h.excerptEnd)}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}
