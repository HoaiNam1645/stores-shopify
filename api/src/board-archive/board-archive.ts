import type { RawAttachment, RawCard } from './board-archive.client.js';

/**
 * Mã mẫu ở đầu tên card: "FMP125-D-madonna" → { code: FMP125, prefix: FMP }.
 * Chỉ nhận các tiền tố được cấu hình; tên không bắt đầu bằng mã thì bỏ.
 */
export function cardCode(name: string, prefixes: string[]): { code: string; prefix: string } | null {
  const m = name.trim().match(/^([A-Za-z]+)\s*(\d+)/);
  if (!m) return null;
  const prefix = m[1]!.toUpperCase();
  if (!prefixes.includes(prefix)) return null;
  return { code: `${prefix}${m[2]}`, prefix };
}

const IMAGE = /^image\/(png|jpe?g|webp|gif)$/i;

export function isImage(a: Pick<RawAttachment, 'mimeType' | 'isUpload' | 'name'>): boolean {
  if (!a.isUpload) return false;
  if (a.mimeType) return IMAGE.test(a.mimeType);
  return /\.(png|jpe?g|webp|gif)$/i.test(a.name);
}

/** Ảnh của card: ảnh bìa trước, rồi theo thứ tự trên board. Card không có ảnh nào thì rỗng. */
export function cardImages(card: Pick<RawCard, 'attachments' | 'idAttachmentCover'>): RawAttachment[] {
  const imgs = card.attachments.filter(isImage);
  const cover = imgs.find((a) => a.id === card.idAttachmentCover);
  return cover ? [cover, ...imgs.filter((a) => a !== cover)] : imgs;
}

export function extOf(a: Pick<RawAttachment, 'mimeType' | 'name'>): string {
  const m = (a.mimeType ?? '').toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  if (m.includes('jp')) return 'jpg';
  return a.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
}

export const storageKeyOf = (cardId: string, attId: string, ext: string) => `archive/${cardId}/${attId}.${ext}`;
export const thumbKeyOf = (cardId: string, attId: string) => `archive/${cardId}/${attId}.thumb.webp`;

/** Link board ("https://trello.com/b/6F18Kip0/ten-board"), shortLink hoặc mã board → mã dùng để gọi API; sai dạng thì null. */
export function boardRef(input: string): string | null {
  const s = input.trim();
  const m = s.match(/^(?:https?:\/\/)?(?:www\.)?trello\.com\/b\/([A-Za-z0-9]{6,32})(?:[/?#].*)?$/i);
  if (m) return m[1]!;
  return /^[A-Za-z0-9]{6,32}$/.test(s) ? s : null;
}

/** "fmp, spt  crt" → ["FMP", "SPT", "CRT"]: chỉ chữ cái, không trùng. */
export function parsePrefixes(input: string | string[]): string[] {
  const parts = (Array.isArray(input) ? input : input.split(/[\s,;]+/)).map((p) => p.trim().toUpperCase()).filter(Boolean);
  return [...new Set(parts)].filter((p) => /^[A-Z]{1,10}$/.test(p));
}
