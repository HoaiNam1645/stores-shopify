import { HttpException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { APP_ENV, type AppEnv } from '../common/env.js';

export interface RawAttachment {
  id: string;
  name: string;
  bytes: number | null;
  mimeType: string | null;
  isUpload: boolean;
  url: string;
}

export interface RawCard {
  id: string;
  name: string;
  idList: string;
  closed: boolean;
  idAttachmentCover: string | null;
  shortUrl: string;
  labels: { name: string; color: string | null }[];
  attachments: RawAttachment[];
}

export interface RawBoard {
  id: string;
  name: string;
  shortLink: string;
  url: string;
  closed: boolean;
}

export class BoardSourceError extends HttpException {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Giới hạn của board: 100 request / 10 giây mỗi token. Giữ khoảng 8 request/giây. */
const GAP_MS = 125;

/** Đọc board lưu trữ (chỉ đọc): danh sách card kèm file đính kèm, tải file gốc. */
@Injectable()
export class BoardArchiveClient {
  private last = 0;

  constructor(@Inject(APP_ENV) private readonly env: AppEnv) {}

  config() {
    if (!this.env.boardSource) throw new ServiceUnavailableException('Chưa cấu hình khoá board lưu trữ (BOARD_SOURCE_KEY, BOARD_SOURCE_TOKEN)');
    return this.env.boardSource;
  }

  private async request(url: string, binary: boolean): Promise<Response> {
    const cfg = this.config();
    for (let attempt = 1; ; attempt++) {
      const wait = this.last + GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      this.last = Date.now();
      let res: Response;
      try {
        res = await fetch(url, {
          headers: { Authorization: `OAuth oauth_consumer_key="${cfg.key}", oauth_token="${cfg.token}"`, Accept: binary ? '*/*' : 'application/json' },
          signal: AbortSignal.timeout(binary ? 180_000 : 60_000),
        });
      } catch {
        if (attempt < 4) {
          await sleep(1000 * attempt);
          continue;
        }
        throw new BoardSourceError('Không kết nối được board lưu trữ', 502);
      }
      if (res.ok) return res;
      if ((res.status === 429 || res.status >= 500) && attempt < 5) {
        await sleep(res.status === 429 ? 10_000 : 2000 * attempt);
        continue;
      }
      if (res.status === 401) throw new BoardSourceError('Board từ chối khoá (401): kiểm tra BOARD_SOURCE_KEY, BOARD_SOURCE_TOKEN', 502);
      throw new BoardSourceError(`Board lưu trữ lỗi ${res.status}`, res.status === 404 ? 404 : 502);
    }
  }

  /** Thông tin board theo mã hoặc shortLink; 404 nếu không có hoặc khoá không có quyền. */
  async board(ref: string): Promise<RawBoard> {
    const res = await this.request(`https://api.trello.com/1/boards/${encodeURIComponent(ref)}?fields=name,shortLink,url,closed`, false);
    return (await res.json()) as RawBoard;
  }

  async lists(boardId: string): Promise<Map<string, string>> {
    const res = await this.request(`https://api.trello.com/1/boards/${encodeURIComponent(boardId)}/lists?filter=all&fields=name`, false);
    const rows = (await res.json()) as { id: string; name: string }[];
    return new Map(rows.map((l) => [l.id, l.name]));
  }

  async cards(boardId: string): Promise<RawCard[]> {
    const url =
      `https://api.trello.com/1/boards/${encodeURIComponent(boardId)}/cards/all` +
      '?fields=name,idList,closed,idAttachmentCover,shortUrl,labels&attachments=true&attachment_fields=id,name,bytes,mimeType,isUpload,url';
    const res = await this.request(url, false);
    return (await res.json()) as RawCard[];
  }

  /** File gốc của một file đính kèm (cần xác thực). */
  async download(url: string): Promise<Buffer> {
    if (!/^https:\/\/([a-z0-9-]+\.)*trello\.com\//i.test(url)) throw new BoardSourceError('Link file không thuộc board', 400);
    const res = await this.request(url, true);
    return Buffer.from(await res.arrayBuffer());
  }
}
