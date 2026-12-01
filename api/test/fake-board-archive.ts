import sharp from 'sharp';
import type { RawCard } from '../src/board-archive/board-archive.client.js';

/** Board lưu trữ giả: card theo dạng API thật, file ảnh tạo bằng sharp. */
export class FakeBoardArchive {
  data: RawCard[] = [];
  cards = async () => this.data;
  files = new Map<string, Buffer>();
  downloads: string[] = [];
  failUrls = new Set<string>();

  config() {
    return { key: 'k', token: 't', board: 'b', prefixes: ['FMP', 'SPT', 'CRT'] };
  }

  async reset() {
    this.downloads = [];
    this.failUrls.clear();
    const png = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#c33' } }).png().toBuffer();
    const jpg = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#33c' } }).jpeg().toBuffer();
    const att = (id: string, name: string, mimeType: string | null, isUpload = true) => ({ id, name, bytes: 1, mimeType, isUpload, url: `https://trello.com/1/cards/x/attachments/${id}/download/${name}` });
    this.data = [
      { id: 'c1', name: 'FMP125-D-madonna', idList: 'L1', closed: false, idAttachmentCover: 'a2', shortUrl: 'https://trello.com/c/c1', labels: [{ name: 'Done', color: 'green' }], attachments: [att('a1', 'detail.jpg', 'image/jpeg'), att('a2', 'cover.png', 'image/png'), att('a3', 'print.pdf', 'application/pdf'), att('a4', 'link', null, false)] },
      { id: 'c2', name: 'SPT 7 sports', idList: 'L2', closed: true, idAttachmentCover: null, shortUrl: 'https://trello.com/c/c2', labels: [], attachments: [att('b1', 'one.jpg', 'image/jpeg')] },
      { id: 'c3', name: 'CRT9 cats', idList: 'L1', closed: false, idAttachmentCover: null, shortUrl: 'https://trello.com/c/c3', labels: [], attachments: [att('d1', 'only.pdf', 'application/pdf')] },
      { id: 'c4', name: 'TV300 tivi', idList: 'L1', closed: false, idAttachmentCover: 'e1', shortUrl: 'https://trello.com/c/c4', labels: [], attachments: [att('e1', 'tv.png', 'image/png')] },
    ];
    this.files.clear();
    for (const c of this.data) for (const a of c.attachments) this.files.set(a.url, a.mimeType === 'image/png' ? png : a.mimeType === 'image/jpeg' ? jpg : Buffer.from('%PDF'));
  }

  async lists() {
    return new Map([
      ['L1', 'Lịch 2021'],
      ['L2', 'Thể thao'],
    ]);
  }



  async download(url: string) {
    this.downloads.push(url);
    if (this.failUrls.has(url)) throw new Error('boom');
    const f = this.files.get(url);
    if (!f) throw new Error('404');
    return f;
  }
}
