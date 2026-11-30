export type KeywordLevel = "BLOCK" | "WARN";

export interface Keyword {
  id: string;
  phrase: string;
  group: string;
  level: KeywordLevel;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface KeywordHit {
  keywordId: string;
  phrase: string;
  level: KeywordLevel;
  group: string;
  field: string;
  label: string;
  start: number;
  end: number;
  excerpt: string;
  excerptStart: number;
  excerptEnd: number;
}

export type SkipReason = "empty" | "too_long" | "duplicate_in_input" | "exists";

export const LEVEL_LABEL: Record<KeywordLevel, string> = { BLOCK: "Chặn đăng", WARN: "Chỉ cảnh báo" };

export const SKIP_LABEL: Record<SkipReason, string> = {
  empty: "không có chữ hoặc số",
  too_long: "dài quá 100 ký tự",
  duplicate_in_input: "trùng dòng khác trong lần thêm này",
  exists: "đã có trong danh sách",
};

/** Bỏ dấu, chữ thường: dùng để tìm trong danh sách (cùng quy tắc với máy chủ). */
export function fold(s: string): string {
  return s
    .replace(/[đĐ]/g, "d")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
