import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, type OnApplicationBootstrap } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import sharp from 'sharp';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { APP_ENV, type AppEnv } from '../common/env.js';
import { parseOrThrow } from '../common/zod.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../uploads/storage.service.js';
import { ArchiveRefreshService } from './archive-refresh.service.js';
import { BoardArchiveClient, BoardSourceError, type RawCard } from './board-archive.client.js';
import { boardRef, cardCode, cardImages, extOf, parsePrefixes, storageKeyOf, thumbKeyOf } from './board-archive.js';

export const PAGE = 48;
/** Tải song song ít để nằm trong giới hạn của board. */
const CONCURRENCY = 3;
const THUMB_PX = 480;

const listSchema = z.object({
  q: z.string().trim().max(200).default(''),
  prefix: z.string().trim().max(20).default(''),
  list: z.string().trim().max(200).default(''),
  board: z.string().trim().max(64).default(''),
  /** 1 = chỉ mẫu đã xác nhận, 0 = chỉ mẫu chưa xác nhận. */
  active: z.enum(['', '0', '1']).default(''),
  /** 1 = đã có bản làm mới được giữ, 0 = chưa. */
  refreshed: z.enum(['', '0', '1']).default(''),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

const activeSchema = z.object({
  ids: z.array(z.string().min(1).max(64)).min(1, 'Chọn ít nhất một mẫu').max(1000, 'Tối đa 1000 mẫu mỗi lần'),
  active: z.boolean().default(true),
});

const bulkSchema = z.object({ ids: z.array(z.string().min(1).max(64)).min(1, 'Chọn ít nhất một mẫu').max(500, 'Xoá tối đa 500 mẫu mỗi lần') });

const prefixesSchema = z
  .union([z.string().max(200), z.array(z.string().max(20)).max(20)])
  .transform(parsePrefixes)
  .refine((p) => p.length > 0, 'Nhập ít nhất một mã (chỉ chữ cái), ví dụ FMP, SPT');
const addBoardSchema = z.object({ url: z.string().trim().min(1, 'Dán link board Trello').max(500), prefixes: prefixesSchema });
const editBoardSchema = z.object({ prefixes: prefixesSchema });
const importSchema = z.object({ boardId: z.string().trim().max(64).optional() }).default({});

const imgUrl = (id: string, thumb = false) => `/api/board-archive/images/${id}${thumb ? '?size=thumb' : ''}`;

/**
 * Kho mẫu cũ: cào card (mã theo từng board trong danh sách) và mọi ảnh của card (kèm ảnh bìa) từ board lưu trữ về
 * storage của Macor, tạo ảnh nhỏ cho lưới. Chạy nền một lần cào tại một thời điểm; chạy lại thì bỏ qua ảnh đã có,
 * bỏ qua mẫu đã xoá trong Macor.
 */
@Injectable()
export class BoardArchiveService implements OnApplicationBootstrap {
  private readonly logger = new Logger(BoardArchiveService.name);
  private running: Promise<void> | null = null;
  private stopRequested = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: BoardArchiveClient,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly refresh: ArchiveRefreshService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  async onApplicationBootstrap() {
    // Lần cào dở do khởi động lại: đánh dấu dừng (chạy lại sẽ tiếp tục, không tải lại ảnh đã có).
    await this.prisma.archiveRun.updateMany({ where: { status: 'RUNNING' }, data: { status: 'STOPPED', error: 'Dừng do máy chủ khởi động lại', finishedAt: new Date() } });
  }

  // ------------------------------------------------------------------ cào

  async startImport(actor: AuthUser, body: unknown = {}) {
    this.client.config();
    const { boardId } = parseOrThrow(importSchema, body ?? {});
    if (this.running) throw new ConflictException('Đang cào, chờ xong rồi chạy lại');
    const boards = await this.boardRows();
    const targets = boardId ? boards.filter((b) => b.id === boardId) : boards;
    if (boardId && !targets.length) throw new NotFoundException('Không tìm thấy board');
    if (!targets.length) throw new BadRequestException(['Chưa có board nào. Thêm link board trước.']);
    const run = await this.prisma.archiveRun.create({ data: { status: 'RUNNING', boardId: boardId ?? null, createdById: actor.id } });
    await this.audit.record({ actorId: actor.id, action: 'archive.import', targetType: 'archive_run', targetId: run.id, meta: { boards: targets.map((b) => b.shortLink) } });
    this.stopRequested = false;
    this.running = this.runImport(run.id, targets)
      .catch(async (err) => {
        this.logger.error('Lỗi cào kho mẫu', err as Error);
        await this.prisma.archiveRun.update({ where: { id: run.id }, data: { status: 'FAILED', error: String((err as Error).message).slice(0, 500), finishedAt: new Date() } });
      })
      .finally(() => {
        this.running = null;
      });
    return { run: await this.runView(run.id) };
  }

  /** Dừng lần cào đang chạy (sau các ảnh đang tải dở). */
  async stopImport() {
    if (!this.running) throw new BadRequestException(['Không có lần cào nào đang chạy']);
    this.stopRequested = true;
    return { stopping: true };
  }

  /** Chờ lần cào hiện tại xong (test). */
  async waitImport() {
    await this.running;
  }

  private async runImport(runId: string, boards: { id: string; prefixes: string[] }[]) {
    const deleted = new Set((await this.prisma.archiveCard.findMany({ where: { deletedAt: { not: null } }, select: { id: true } })).map((c) => c.id));
    type Todo = { card: RawCard; boardId: string; listName: string | null; code: { code: string; prefix: string }; images: ReturnType<typeof cardImages> };
    const todo: Todo[] = [];
    for (const b of boards) {
      const [lists, raw] = await Promise.all([this.client.lists(b.id), this.client.cards(b.id)]);
      for (const card of raw) {
        const code = cardCode(card.name, b.prefixes);
        const images = cardImages(card);
        if (code && images.length && !deleted.has(card.id)) todo.push({ card, boardId: b.id, listName: lists.get(card.idList) ?? null, code, images });
      }
    }
    await this.prisma.archiveRun.update({ where: { id: runId }, data: { totalCards: todo.length } });

    let done = 0;
    let images = 0;
    let bytes = 0n;
    let failed = 0;
    const queue = [...todo];
    const worker = async () => {
      for (let x = queue.shift(); x && !this.stopRequested; x = queue.shift()) {
        try {
          const r = await this.importCard(x.card, x.boardId, x.code, x.images, x.listName);
          images += r.images;
          bytes += BigInt(r.bytes);
        } catch (err) {
          failed++;
          this.logger.warn(`Không cào được card ${x.card.id}: ${(err as Error).message}`);
        }
        done++;
        if (done % 5 === 0 || done === todo.length) {
          await this.prisma.archiveRun.update({ where: { id: runId }, data: { doneCards: done, images, bytes, failed } });
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    await this.prisma.archiveRun.update({
      where: { id: runId },
      data: { status: this.stopRequested ? 'STOPPED' : 'DONE', doneCards: done, images, bytes, failed, finishedAt: new Date(), error: this.stopRequested ? 'Đã dừng theo yêu cầu' : null },
    });
  }

  // ------------------------------------------------------------------ board

  /**
   * Danh sách board. Lần đầu (danh sách trống) thêm board mặc định trong cấu hình máy chủ và gắn các mẫu đã cào trước đó vào board đó.
   */
  private async boardRows() {
    const rows = await this.prisma.archiveBoard.findMany({ orderBy: { createdAt: 'asc' } });
    const cfg = this.env.boardSource;
    if (rows.length || !cfg?.board) return rows;
    const b = await this.client.board(cfg.board);
    const row = await this.prisma.archiveBoard.upsert({
      where: { id: b.id },
      create: { id: b.id, shortLink: b.shortLink, name: b.name.slice(0, 200), url: b.url, prefixes: cfg.prefixes },
      update: {},
    });
    await this.prisma.archiveCard.updateMany({ where: { boardId: null }, data: { boardId: row.id } });
    return [row];
  }

  async boards() {
    if (!this.env.boardSource) return { boards: [], configured: false };
    const rows = await this.boardRows();
    const counts = await this.prisma.archiveCard.groupBy({ by: ['boardId'], where: { deletedAt: null }, _count: { _all: true }, _sum: { imageCount: true } });
    const by = new Map(counts.map((c) => [c.boardId, c]));
    return {
      configured: true,
      boards: rows.map((b) => ({ id: b.id, shortLink: b.shortLink, name: b.name, url: b.url, prefixes: b.prefixes, cards: by.get(b.id)?._count._all ?? 0, images: by.get(b.id)?._sum.imageCount ?? 0, createdAt: b.createdAt })),
    };
  }

  /** Thêm board theo link: kiểm tra khoá đọc được board, lưu tên và các mã cần cào. */
  async addBoard(body: unknown, actor: AuthUser) {
    this.client.config();
    const f = parseOrThrow(addBoardSchema, body);
    const ref = boardRef(f.url);
    if (!ref) throw new BadRequestException(['Link board không hợp lệ (dạng https://trello.com/b/…)']);
    await this.boardRows();
    let b;
    try {
      b = await this.client.board(ref);
    } catch (err) {
      if (err instanceof BoardSourceError && (err.getStatus() === 404 || err.getStatus() === 400)) throw new BadRequestException(['Không đọc được board: sai link hoặc khoá Trello không có quyền xem board này']);
      throw err;
    }
    if (await this.prisma.archiveBoard.findUnique({ where: { id: b.id } })) throw new ConflictException('Board này đã có trong danh sách');
    const row = await this.prisma.archiveBoard.create({ data: { id: b.id, shortLink: b.shortLink, name: b.name.slice(0, 200), url: b.url, prefixes: f.prefixes, createdById: actor.id } });
    await this.audit.record({ actorId: actor.id, action: 'archive.board.add', targetType: 'archive_board', targetId: row.id, meta: { name: row.name, prefixes: row.prefixes } });
    return { board: row };
  }

  async updateBoard(id: string, body: unknown, actor: AuthUser) {
    const f = parseOrThrow(editBoardSchema, body);
    const exists = await this.prisma.archiveBoard.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException('Không tìm thấy board');
    const row = await this.prisma.archiveBoard.update({ where: { id }, data: { prefixes: f.prefixes } });
    await this.audit.record({ actorId: actor.id, action: 'archive.board.update', targetType: 'archive_board', targetId: id, meta: { prefixes: row.prefixes } });
    return { board: row };
  }

  /** Bỏ board khỏi danh sách cào. Mẫu đã cào vẫn giữ trong kho. */
  async removeBoard(id: string, actor: AuthUser) {
    if (this.running) throw new ConflictException('Đang cào, chờ xong rồi bỏ board');
    const exists = await this.prisma.archiveBoard.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException('Không tìm thấy board');
    await this.prisma.archiveBoard.delete({ where: { id } });
    await this.audit.record({ actorId: actor.id, action: 'archive.board.remove', targetType: 'archive_board', targetId: id, meta: { name: exists.name } });
    return { removed: true };
  }

  /** Một card: tải ảnh còn thiếu (ảnh bìa trước), tạo ảnh nhỏ, lưu thông tin. Ảnh đã có thì bỏ qua. */
  private async importCard(card: RawCard, boardId: string, code: { code: string; prefix: string }, atts: ReturnType<typeof cardImages>, listName: string | null) {
    const have = new Set((await this.prisma.archiveImage.findMany({ where: { cardId: card.id }, select: { id: true } })).map((i) => i.id));
    const base = { boardId, code: code.code, prefix: code.prefix, name: card.name.trim().slice(0, 500), listName, url: card.shortUrl, labels: card.labels.map((l) => l.name).filter(Boolean) };
    await this.prisma.archiveCard.upsert({ where: { id: card.id }, create: { id: card.id, ...base }, update: base });
    let newImages = 0;
    let newBytes = 0;
    for (const [position, a] of atts.entries()) {
      if (have.has(a.id)) continue;
      const buf = await this.client.download(a.url);
      const key = storageKeyOf(card.id, a.id, extOf(a));
      await this.storage.put(key, buf, a.mimeType ?? undefined);
      let width: number | null = null;
      let height: number | null = null;
      let thumbKey: string | null = null;
      try {
        const img = sharp(buf, { failOn: 'none' });
        const meta = await img.metadata();
        width = meta.width ?? null;
        height = meta.height ?? null;
        const thumb = await img.rotate().resize({ width: THUMB_PX, height: THUMB_PX, fit: 'inside', withoutEnlargement: true }).webp({ quality: 76 }).toBuffer();
        thumbKey = thumbKeyOf(card.id, a.id);
        await this.storage.put(thumbKey, thumb, 'image/webp');
      } catch {
        // Ảnh hỏng hoặc định dạng lạ: vẫn giữ file gốc, lưới dùng ảnh gốc.
      }
      await this.prisma.archiveImage.create({
        data: { id: a.id, cardId: card.id, name: a.name.slice(0, 500), mimeType: a.mimeType ?? 'application/octet-stream', bytes: buf.length, width, height, storageKey: key, thumbKey, isCover: a.id === card.idAttachmentCover, position },
      });
      newImages++;
      newBytes += buf.length;
    }
    // Thứ tự, ảnh bìa và tổng theo các ảnh hiện có.
    const all = await this.prisma.archiveImage.findMany({ where: { cardId: card.id }, select: { id: true, bytes: true } });
    const order = new Map(atts.map((a, i) => [a.id, i]));
    for (const img of all) if (order.has(img.id)) await this.prisma.archiveImage.update({ where: { id: img.id }, data: { position: order.get(img.id)!, isCover: img.id === card.idAttachmentCover } });
    const cover = atts.find((a) => a.id === card.idAttachmentCover) ?? atts[0];
    await this.prisma.archiveCard.update({
      where: { id: card.id },
      data: { coverId: cover?.id ?? null, imageCount: all.length, bytes: BigInt(all.reduce((n, i) => n + i.bytes, 0)), importedAt: new Date() },
    });
    return { images: newImages, bytes: newBytes };
  }

  private async runView(id: string) {
    const r = await this.prisma.archiveRun.findUniqueOrThrow({ where: { id } });
    return { ...r, bytes: Number(r.bytes) };
  }

  /** Lần cào gần nhất (tiến độ). */
  async lastRun() {
    const r = await this.prisma.archiveRun.findFirst({ orderBy: { startedAt: 'desc' } });
    return { run: r ? { ...r, bytes: Number(r.bytes) } : null, running: !!this.running };
  }

  // ------------------------------------------------------------------ xem

  private where(f: z.output<typeof listSchema>): Prisma.ArchiveCardWhereInput {
    const and: Prisma.ArchiveCardWhereInput[] = [{ deletedAt: null }];
    if (f.prefix) and.push({ prefix: f.prefix.toUpperCase() });
    if (f.list) and.push({ listName: f.list });
    if (f.board) and.push({ boardId: f.board });
    if (f.active === '1') and.push({ activeAt: { not: null } });
    if (f.active === '0') and.push({ activeAt: null });
    if (f.refreshed === '1') and.push({ refreshes: { some: { kept: true } } });
    if (f.refreshed === '0') and.push({ refreshes: { none: { kept: true } } });
    if (f.q) and.push({ OR: [{ code: { contains: f.q, mode: 'insensitive' } }, { name: { contains: f.q, mode: 'insensitive' } }] });
    return { AND: and };
  }

  async list(query: unknown) {
    const f = parseOrThrow(listSchema, query);
    const where = this.where(f);
    const [rows, total] = await Promise.all([
      this.prisma.archiveCard.findMany({
        where,
        include: { refreshes: { where: { kept: true }, select: { id: true }, take: 1 } },
        orderBy: [{ prefix: 'asc' }, { code: 'asc' }],
        skip: (f.page - 1) * PAGE,
        take: PAGE,
      }),
      this.prisma.archiveCard.count({ where }),
    ]);
    const covers = await this.prisma.archiveImage.findMany({ where: { id: { in: rows.map((r) => r.coverId).filter((x): x is string => !!x) } }, select: { id: true } });
    const ok = new Set(covers.map((c) => c.id));
    const ai = await this.aiCounts(rows.map((r) => r.id));
    return {
      cards: rows.map((c) => ({ id: c.id, code: c.code, prefix: c.prefix, name: c.name, listName: c.listName, boardId: c.boardId, active: !!c.activeAt, refreshed: c.refreshes[0] ? `/api/board-archive/refresh/images/${c.refreshes[0].id}?size=thumb` : null, ai: ai.get(c.id) ?? null, imageCount: c.imageCount, bytes: Number(c.bytes), cover: c.coverId && ok.has(c.coverId) ? imgUrl(c.coverId, true) : null })),
      total,
      page: f.page,
      pages: Math.max(1, Math.ceil(total / PAGE)),
    };
  }

  /** Số bản làm mới bằng AI theo trạng thái của từng mẫu (giống cách đếm ở tab AI). Mẫu chưa từng làm mới thì không có trong map. */
  private async aiCounts(cardIds: string[]) {
    const out = new Map<string, { queued: number; running: number; pending: number; kept: number; rejected: number; failed: number }>();
    if (!cardIds.length) return out;
    const groups = await this.prisma.archiveRefresh.groupBy({ by: ['cardId', 'status', 'kept'], where: { cardId: { in: cardIds } }, _count: { _all: true } });
    for (const g of groups) {
      const c = out.get(g.cardId) ?? { queued: 0, running: 0, pending: 0, kept: 0, rejected: 0, failed: 0 };
      const n = g._count._all;
      if (g.status === 'QUEUED') c.queued += n;
      else if (g.status === 'RUNNING') c.running += n;
      else if (g.status === 'FAILED') c.failed += n;
      else if (g.kept === true) c.kept += n;
      else if (g.kept === false) c.rejected += n;
      else c.pending += n;
      out.set(g.cardId, c);
    }
    return out;
  }

  /** Tổng quan và bộ lọc: theo tiền tố, theo list. */
  async facets() {
    const live = { deletedAt: null };
    const [byPrefix, byList, sum, byBoard, boards, active, refreshed] = await Promise.all([
      this.prisma.archiveCard.groupBy({ by: ['prefix'], where: live, _count: { _all: true }, orderBy: { prefix: 'asc' } }),
      this.prisma.archiveCard.groupBy({ by: ['listName'], where: live, _count: { _all: true }, orderBy: { listName: 'asc' } }),
      this.prisma.archiveCard.aggregate({ where: live, _count: { _all: true }, _sum: { imageCount: true, bytes: true } }),
      this.prisma.archiveCard.groupBy({ by: ['boardId'], where: live, _count: { _all: true } }),
      this.prisma.archiveBoard.findMany({ select: { id: true, name: true }, orderBy: { createdAt: 'asc' } }),
      this.prisma.archiveCard.count({ where: { ...live, activeAt: { not: null } } }),
      this.prisma.archiveCard.count({ where: { ...live, refreshes: { some: { kept: true } } } }),
    ]);
    const boardCount = new Map(byBoard.map((b) => [b.boardId, b._count._all]));
    return {
      prefixes: byPrefix.map((p) => ({ prefix: p.prefix, count: p._count._all })),
      boards: boards.map((b) => ({ id: b.id, name: b.name, count: boardCount.get(b.id) ?? 0 })).filter((b) => b.count > 0),
      lists: byList.filter((l) => l.listName).map((l) => ({ name: l.listName!, count: l._count._all })),
      active,
      refreshed,
      totals: { cards: sum._count._all, images: sum._sum.imageCount ?? 0, bytes: Number(sum._sum.bytes ?? 0n) },
    };
  }

  async detail(id: string) {
    const c = await this.prisma.archiveCard.findUnique({ where: { id }, include: { images: { orderBy: { position: 'asc' } }, board: { select: { name: true } } } });
    if (!c || c.deletedAt) throw new NotFoundException('Không tìm thấy mẫu');
    return {
      card: {
        id: c.id,
        code: c.code,
        prefix: c.prefix,
        name: c.name,
        listName: c.listName,
        boardName: c.board?.name ?? null,
        active: !!c.activeAt,
        activeAt: c.activeAt,
        url: c.url,
        labels: c.labels,
        imageCount: c.imageCount,
        bytes: Number(c.bytes),
        importedAt: c.importedAt,
        images: c.images.map((i) => ({ id: i.id, name: i.name, mimeType: i.mimeType, bytes: i.bytes, width: i.width, height: i.height, isCover: i.isCover, url: imgUrl(i.id), thumbUrl: imgUrl(i.id, !!i.thumbKey) })),
        refreshes: await this.refresh.ofCard(c.id),
      },
    };
  }

  /** File ảnh (gốc hoặc ảnh nhỏ). */
  async image(id: string, thumb: boolean) {
    const i = await this.prisma.archiveImage.findUnique({ where: { id }, include: { card: { select: { deletedAt: true } } } });
    if (!i || i.card.deletedAt) throw new NotFoundException('Không tìm thấy ảnh');
    const useThumb = thumb && !!i.thumbKey;
    return { body: await this.storage.get(useThumb ? i.thumbKey! : i.storageKey), mimeType: useThumb ? 'image/webp' : i.mimeType, name: i.name };
  }

  // ------------------------------------------------------------------ xoá

  /** Xoá mẫu: xoá ảnh khỏi storage, giữ dấu đã xoá để lần cào sau không lấy lại. */
  async remove(ids: string[], actor: AuthUser) {
    const cards = await this.prisma.archiveCard.findMany({ where: { id: { in: ids }, deletedAt: null }, include: { images: { select: { storageKey: true, thumbKey: true } } } });
    if (!cards.length) throw new NotFoundException('Không tìm thấy mẫu');
    const keys = cards.flatMap((c) => c.images.flatMap((i) => [i.storageKey, i.thumbKey].filter((k): k is string => !!k)));
    for (let i = 0; i < keys.length; i += 500) await this.storage.delete(keys.slice(i, i + 500));
    await this.refresh.removeForCards(cards.map((c) => c.id));
    await this.prisma.$transaction([
      this.prisma.archiveImage.deleteMany({ where: { cardId: { in: cards.map((c) => c.id) } } }),
      this.prisma.archiveCard.updateMany({ where: { id: { in: cards.map((c) => c.id) } }, data: { deletedAt: new Date(), imageCount: 0, bytes: 0n, coverId: null } }),
    ]);
    await this.audit.record({ actorId: actor.id, action: 'archive.delete', targetType: 'archive_card', targetId: cards[0]!.id, meta: { count: cards.length, codes: cards.slice(0, 50).map((c) => c.code) } });
    return { deleted: cards.length };
  }

  /** Xác nhận (hoặc bỏ xác nhận) mẫu dùng để làm lại mockup. */
  async setActive(body: unknown, actor: AuthUser) {
    const f = parseOrThrow(activeSchema, body);
    const r = await this.prisma.archiveCard.updateMany({
      where: { id: { in: f.ids }, deletedAt: null },
      data: f.active ? { activeAt: new Date(), activeById: actor.id } : { activeAt: null, activeById: null },
    });
    if (!r.count) throw new NotFoundException('Không tìm thấy mẫu');
    await this.audit.record({ actorId: actor.id, action: f.active ? 'archive.activate' : 'archive.deactivate', targetType: 'archive_card', targetId: f.ids[0]!, meta: { count: r.count } });
    return { updated: r.count, active: f.active };
  }

  removeMany(body: unknown, actor: AuthUser) {
    return this.remove(parseOrThrow(bulkSchema, body).ids, actor);
  }
}
