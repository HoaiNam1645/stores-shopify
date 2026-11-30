import { findKeywordHits, htmlToText, normalizeKeyword, type KeywordRule } from './keyword-matcher.js';

const rule = (phrase: string, level: KeywordRule['level'] = 'BLOCK', id = phrase): KeywordRule => ({
  id,
  phrase,
  normalized: normalizeKeyword(phrase),
  level,
  group: 'Thương hiệu',
});

const check = (rules: KeywordRule[], text: string) => findKeywordHits(rules, [{ field: 'title', label: 'Tên', text }]);

describe('normalizeKeyword', () => {
  it('bỏ dấu, hoa thường, gộp ký tự phân cách', () => {
    expect(normalizeKeyword('  Hello-Kitty__ ')).toBe('hello kitty');
    expect(normalizeKeyword('Đội Tuyển Việt Nam')).toBe('doi tuyen viet nam');
    expect(normalizeKeyword('NIKÉ®')).toBe('nike');
    expect(normalizeKeyword('!!!')).toBe('');
  });

  it('chuỗi dạng NFD (dấu tách rời) cho cùng kết quả với NFC', () => {
    expect(normalizeKeyword('Café Đà Nẵng'.normalize('NFD'))).toBe('cafe da nang');
  });

  it('giữ chữ không phải Latin', () => {
    expect(normalizeKeyword('ポケモン')).toBe('ポケモン');
    // Dấu của chữ Nhật đổi nghĩa: không được bỏ.
    expect(check([rule('ポケモン')], 'ホケモン')).toEqual([]);
  });
});

describe('findKeywordHits', () => {
  it('khớp không phân biệt hoa thường và dấu', () => {
    expect(check([rule('nike')], 'Áo NIKÉ chính hãng')).toHaveLength(1);
    expect(check([rule('Đà Nẵng')], 'quà tặng da nang')).toHaveLength(1);
  });

  it('chỉ khớp nguyên từ, không bắt trong từ khác', () => {
    expect(check([rule('ass')], 'First class shirt')).toEqual([]);
    expect(check([rule('dior')], 'Diorama print')).toEqual([]);
    expect(check([rule('dior')], 'Dior style')).toHaveLength(1);
  });

  it('cụm từ khớp bất kể ký tự phân cách', () => {
    expect(check([rule('hello kitty')], 'Áo hello-kitty dễ thương')).toHaveLength(1);
    expect(check([rule('hello kitty')], 'HELLO_KITTY')).toHaveLength(1);
    expect(check([rule('hello kitty')], 'hello, my kitty')).toEqual([]);
  });

  it('trả vị trí trong văn bản gốc và đoạn trích', () => {
    const text = 'Áo thun Hello-Kitty in tên riêng';
    const [hit] = check([rule('hello kitty')], text);
    expect(text.slice(hit!.start, hit!.end)).toBe('Hello-Kitty');
    expect(hit!.excerpt.slice(hit!.excerptStart, hit!.excerptEnd)).toBe('Hello-Kitty');
  });

  it('vị trí đúng cả khi văn bản có dấu dạng NFD và emoji', () => {
    const text = '🎁 Quà tạng Marvel 🎁';
    const [hit] = check([rule('marvel')], text);
    expect(text.slice(hit!.start, hit!.end)).toBe('Marvel');
    const [hit2] = check([rule('quà tặng')], text);
    expect(text.slice(hit2!.start, hit2!.end)).toBe('Quà tạng');
  });

  it('đoạn trích dài có dấu … ở hai đầu', () => {
    const text = `${'mở đầu '.repeat(20)}Pokemon${' kết thúc'.repeat(20)}`;
    const [hit] = check([rule('pokemon')], text);
    expect(hit!.excerpt.startsWith('…')).toBe(true);
    expect(hit!.excerpt.endsWith('…')).toBe(true);
    expect(hit!.excerpt.slice(hit!.excerptStart, hit!.excerptEnd)).toBe('Pokemon');
  });

  it('chặn xếp trước cảnh báo; mỗi từ khoá một lần mỗi trường; báo riêng từng trường', () => {
    const hits = findKeywordHits(
      [rule('official', 'WARN'), rule('disney')],
      [
        { field: 'title', label: 'Tên', text: 'Official Disney tee, official!' },
        { field: 'tags', label: 'Tags', text: 'disney, gift' },
      ],
    );
    expect(hits.map((h) => `${h.level}:${h.phrase}@${h.field}`)).toEqual([
      'BLOCK:disney@title',
      'BLOCK:disney@tags',
      'WARN:official@title',
    ]);
  });

  it('bỏ qua từ khoá rỗng sau chuẩn hoá', () => {
    expect(check([rule('???')], 'anything ???')).toEqual([]);
  });
});

describe('htmlToText', () => {
  it('bỏ thẻ, script, style và giải mã thực thể', () => {
    expect(htmlToText('<p>Áo <b>Mar</b>vel&nbsp;&amp; DC</p><script>var nike=1</script><style>.x{}</style>')).toBe('Áo Mar vel & DC');
  });
});
