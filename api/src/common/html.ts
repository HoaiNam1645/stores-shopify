import sanitizeHtml from 'sanitize-html';

/** Thẻ được giữ trong mô tả; bỏ script, style, sự kiện, thuộc tính inline. */
export function cleanDescription(html: string | null | undefined): string {
  if (!html) return '';
  return sanitizeHtml(html, {
    allowedTags: ['p', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'u', 'span', 'div', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'blockquote', 'img'],
    allowedAttributes: { img: ['src', 'alt'] },
    allowedSchemes: ['https'],
  }).trim();
}
