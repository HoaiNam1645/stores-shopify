/**
 * So khớp từ khoá cấm. Thuần hàm, không phụ thuộc DB, để dùng chung cho trang quản lý,
 * "Thử kiểm tra" và bước kiểm tra trước khi đăng sản phẩm.
 *
 * Quy tắc:
 * - Không phân biệt hoa thường, dấu tiếng Việt và dấu Latin ("Đ" = "d", "É" = "e").
 * - Mọi ký tự không phải chữ/số coi là khoảng trắng: "hello-kitty", "hello_kitty", "Hello  Kitty" như nhau.
 * - Khớp nguyên từ/cụm từ: "ass" không bắt "class", "dior" không bắt "diorama".
 * - Ký tự không phải Latin (chữ Hán, Thái…) vẫn giữ nguyên để so khớp được.
 */

export type KeywordLevel = 'BLOCK' | 'WARN';

export interface KeywordRule {
  id: string;
  phrase: string;
  /** Kết quả normalizeKeyword(phrase); lưu sẵn trong DB. */
  normalized: string;
  level: KeywordLevel;
  group: string;
}

export interface TextField {
  /** Khoá máy, ví dụ "title", "tags", "option.color". */
  field: string;
  /** Nhãn hiển thị, ví dụ "Tên sản phẩm". */
  label: string;
  text: string;
}

export interface KeywordHit {
  keywordId: string;
  phrase: string;
  level: KeywordLevel;
  group: string;
  field: string;
  label: string;
  /** Vị trí trong văn bản gốc (đã bỏ thẻ HTML nếu có), [start, end). */
  start: number;
  end: number;
  /** Đoạn trích quanh chỗ khớp, kèm vị trí khớp trong đoạn trích. */
  excerpt: string;
  excerptStart: number;
  excerptEnd: number;
}

interface Normalized {
  text: string;
  /** map[i] = vị trí ký tự gốc sinh ra text[i]. */
  map: number[];
}

const MARKS = /\p{M}/gu;
const WORD = /[\p{L}\p{N}]/u;

const LATIN = /\p{Script=Latin}/u;
const LONE_MARK = /^\p{M}+$/u;

/** Chỉ bỏ dấu với chữ Latin (gồm tiếng Việt); chữ khác giữ dấu để "ポ" không thành "ホ". */
function foldChar(ch: string): string {
  if (ch === 'đ' || ch === 'Đ') return 'd';
  if (LONE_MARK.test(ch)) return '';
  const decomposed = ch.normalize('NFD');
  if (LATIN.test(decomposed[0]!)) return decomposed.replace(MARKS, '').toLowerCase();
  return ch.toLowerCase();
}

/** Chuẩn hoá có giữ bản đồ vị trí về chuỗi gốc. Khoảng trắng liên tiếp gộp làm một. */
export function normalizeWithMap(input: string): Normalized {
  const out: string[] = [];
  const map: number[] = [];
  let i = 0;
  for (const ch of input) {
    const folded = foldChar(ch);
    for (const c of folded) {
      if (WORD.test(c)) {
        out.push(c);
        map.push(i);
      } else if (out.length && out[out.length - 1] !== ' ') {
        out.push(' ');
        map.push(i);
      }
    }
    // folded rỗng = dấu kết hợp đứng riêng (chuỗi dạng NFD): bỏ qua, không tách từ.
    i += ch.length;
  }
  while (out.length && out[out.length - 1] === ' ') {
    out.pop();
    map.pop();
  }
  return { text: out.join(''), map };
}

export function normalizeKeyword(phrase: string): string {
  return normalizeWithMap(phrase).text;
}

/** Bỏ thẻ HTML và giải mã vài thực thể thường gặp; giữ nguyên độ dài tương đối của chữ. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

const EXCERPT_RADIUS = 40;

function excerptOf(text: string, start: number, end: number) {
  let from = Math.max(0, start - EXCERPT_RADIUS);
  let to = Math.min(text.length, end + EXCERPT_RADIUS);
  // Cắt ở ranh giới từ cho dễ đọc.
  if (from > 0) {
    const sp = text.indexOf(' ', from);
    if (sp !== -1 && sp < start) from = sp + 1;
  }
  if (to < text.length) {
    const sp = text.lastIndexOf(' ', to);
    if (sp > end) to = sp;
  }
  const prefix = from > 0 ? '…' : '';
  const suffix = to < text.length ? '…' : '';
  return {
    excerpt: prefix + text.slice(from, to) + suffix,
    excerptStart: prefix.length + (start - from),
    excerptEnd: prefix.length + (end - from),
  };
}

/**
 * Tìm mọi chỗ khớp. Một từ khoá xuất hiện nhiều lần trong cùng trường chỉ báo một lần
 * (lần đầu), để danh sách lỗi gọn; khác trường thì báo riêng.
 * Kết quả xếp: Chặn trước Cảnh báo, rồi theo thứ tự trường đưa vào.
 */
export function findKeywordHits(rules: KeywordRule[], fields: TextField[]): KeywordHit[] {
  const hits: KeywordHit[] = [];
  const usable = rules.filter((r) => r.normalized.length > 0);
  if (!usable.length) return hits;

  fields.forEach((f) => {
    if (!f.text) return;
    const norm = normalizeWithMap(f.text);
    if (!norm.text) return;
    const haystack = ` ${norm.text} `;
    for (const rule of usable) {
      const needle = ` ${rule.normalized} `;
      const at = haystack.indexOf(needle);
      if (at === -1) continue;
      // at trỏ vào khoảng trắng đệm trong haystack = vị trí bắt đầu cụm trong norm.text.
      const nStart = at;
      const nEnd = at + rule.normalized.length - 1;
      const start = norm.map[nStart]!;
      const lastOrig = norm.map[nEnd]!;
      // Ký tự gốc cuối có thể là cặp surrogate.
      const end = lastOrig + (f.text.codePointAt(lastOrig)! > 0xffff ? 2 : 1);
      hits.push({
        keywordId: rule.id,
        phrase: rule.phrase,
        level: rule.level,
        group: rule.group,
        field: f.field,
        label: f.label,
        start,
        end,
        ...excerptOf(f.text, start, end),
      });
    }
  });

  const order = new Map(fields.map((f, i) => [f.field, i]));
  return hits.sort((a, b) => (a.level === b.level ? order.get(a.field)! - order.get(b.field)! || a.start - b.start : a.level === 'BLOCK' ? -1 : 1));
}
