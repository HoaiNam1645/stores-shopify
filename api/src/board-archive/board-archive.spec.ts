import { boardRef, parsePrefixes } from './board-archive.js';

describe('boardRef', () => {
  it('nhận link board, shortLink, mã board', () => {
    expect(boardRef('https://trello.com/b/6F18Kip0')).toBe('6F18Kip0');
    expect(boardRef('https://trello.com/b/6F18Kip0/kho-luu-tru-2021-fmp-spt')).toBe('6F18Kip0');
    expect(boardRef(' trello.com/b/6F18Kip0?x=1 ')).toBe('6F18Kip0');
    expect(boardRef('6201f9ec74485e0a08c9df6d')).toBe('6201f9ec74485e0a08c9df6d');
  });
  it('từ chối link khác', () => {
    expect(boardRef('https://trello.com/c/abcdef12')).toBeNull();
    expect(boardRef('https://evil.com/b/6F18Kip0')).toBeNull();
    expect(boardRef('a/b')).toBeNull();
  });
});

describe('parsePrefixes', () => {
  it('chuẩn hoá, bỏ trùng, bỏ mã sai', () => {
    expect(parsePrefixes('fmp, spt; SPT  crt 12 x-y')).toEqual(['FMP', 'SPT', 'CRT']);
    expect(parsePrefixes(['fmp', ''])).toEqual(['FMP']);
  });
});
