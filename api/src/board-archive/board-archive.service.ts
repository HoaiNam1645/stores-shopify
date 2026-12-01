import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import sharp from 'sharp';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { parseOrThrow } from '../common/zod.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../uploads/storage.service.js';
import { BoardArchiveClient, type RawCard } from './board-archive.client.js';
import { cardCode, cardImages, extOf, storageKeyOf, thumbKeyOf } from './board-archive.js';

export const PAGE = 48;
/** Tải song song ít để nằm trong giới hạn của board. */
const CONCURRENCY = 3;
const THUMB_PX = 480;

const listSchema = z.object({
  q: z.string().trim().max(200).default(''),
  prefix: z.string().trim().max(20).default(''),
  list: z.string().trim().max(200).default(''),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

const bulkSchema = z.object({ ids: z.array(z.string().min(1).max(64)).min(1, 'Chọn ít nhất một mẫu').max(500, 'Xoá tối đa 500 mẫu mỗi lần') });

const imgUrl = (id: string, thumb = false) => `/api/board-archive/images/${id}${thumb ? '?size=thumb' : ''}`;

/**
 * Kho mẫu cũ: cào card (mã theo BOARD_SOURCE_PREFIXES) và mọi ảnh của card (kèm ảnh bìa) từ board lưu trữ về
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
  ) {}

  async onApplicationBootstrap() {
    // Lần cào dở do khởi động lại: đánh dấu dừng (chạy lại sẽ tiếp tục, không tải lại ảnh đã có).
    await this.prisma.archiveRun.updateMany({ where: { status: 'RUNNING' }, data: { status: 'STOPPED', error: 'Dừng do máy chủ khởi động lại', finishedAt: new Date() } });
  }

  // ------------------------------------------------------------------ cào

  async startImport(actor: AuthUser) {
    this.client.config();
    if (this.running) throw new ConflictException('Đang cào, chờ xong rồi chạy lại');
    const run = await this.prisma.archiveRun.create({ data: { status: 'RUNNING', createdById: actor.id } });
    await this.audit.record({ actorId: actor.id, action: 'archive.import', targetType: 'archive_run', targetId: run.id });
    this.stopRequested = false;
    this.running = this.runImport(run.id)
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

  private async runImport(runId: string) {
    const cfg = this.client.config();
    const [lists, raw] = await Promise.all([this.client.lists(), this.client.cards()]);
    const deleted = new Set((await this.prisma.archiveCard.findMany({ where: { deletedAt: { not: null } }, select: { id: true } })).map((c) => c.id));
    const todo = raw
      .map((card) => ({ card, code: cardCode(card.name, cfg.prefixes), images: cardImages(card) }))
      .filter((x): x is { card: RawCard; code: { code: string; prefix: string }; images: ReturnType<typeof cardImages> } => !!x.code && x.images.length > 0 && !deleted.has(x.card.id));
    await this.prisma.archiveRun.update({ where: { id: runId }, data: { totalCards: todo.length } });

    let done = 0;
    let images = 0;
    let bytes = 0n;
    let failed = 0;
    const queue = [...todo];
    const worker = async () => {
      for (let x = queue.shift(); x && !this.stopRequested; x = queue.shift()) {
        try {
          const r = await this.importCard(x.card, x.code, x.images, lists.get(x.card.idList) ?? null);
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

  /** Một card: tải ảnh còn thiếu (ảnh bìa trước), tạo ảnh nhỏ, lưu thông tin. Ảnh đã có thì bỏ qua. */
  private async importCard(card: RawCard, code: { code: string; prefix: string }, atts: ReturnType<typeof cardImages>, listName: string | null) {
    const have = new Set((await this.prisma.archiveImage.findMany({ where: { cardId: card.id }, select: { id: true } })).map((i) => i.id));
    const base = { code: code.code, prefix: code.prefix, name: card.name.trim().slice(0, 500), listName, url: card.shortUrl, labels: card.labels.map((l) => l.name).filter(Boolean) };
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
    if (f.q) and.push({ OR: [{ code: { contains: f.q, mode: 'insensitive' } }, { name: { contains: f.q, mode: 'insensitive' } }] });
    return { AND: and };
  }

  async list(query: unknown) {
    const f = parseOrThrow(listSchema, query);
    const where = this.where(f);
    const [rows, total] = await Promise.all([
      this.prisma.archiveCard.findMany({ where, orderBy: [{ prefix: 'asc' }, { code: 'asc' }], skip: (f.page - 1) * PAGE, take: PAGE }),
      this.prisma.archiveCard.count({ where }),
    ]);
    const covers = await this.prisma.archiveImage.findMany({ where: { id: { in: rows.map((r) => r.coverId).filter((x): x is string => !!x) } }, select: { id: true } });
    const ok = new Set(covers.map((c) => c.id));
    return {
      cards: rows.map((c) => ({ id: c.id, code: c.code, prefix: c.prefix, name: c.name, listName: c.listName, imageCount: c.imageCount, bytes: Number(c.bytes), cover: c.coverId && ok.has(c.coverId) ? imgUrl(c.coverId, true) : null })),
      total,
      page: f.page,
      pages: Math.max(1, Math.ceil(total / PAGE)),
    };
  }

  /** Tổng quan và bộ lọc: theo tiền tố, theo list. */
  async facets() {
    const live = { deletedAt: null };
    const [byPrefix, byList, sum] = await Promise.all([
      this.prisma.archiveCard.groupBy({ by: ['prefix'], where: live, _count: { _all: true }, orderBy: { prefix: 'asc' } }),
      this.prisma.archiveCard.groupBy({ by: ['listName'], where: live, _count: { _all: true }, orderBy: { listName: 'asc' } }),
      this.prisma.archiveCard.aggregate({ where: live, _count: { _all: true }, _sum: { imageCount: true, bytes: true } }),
    ]);
    return {
      prefixes: byPrefix.map((p) => ({ prefix: p.prefix, count: p._count._all })),
      lists: byList.filter((l) => l.listName).map((l) => ({ name: l.listName!, count: l._count._all })),
      totals: { cards: sum._count._all, images: sum._sum.imageCount ?? 0, bytes: Number(sum._sum.bytes ?? 0n) },
    };
  }

  async detail(id: string) {
    const c = await this.prisma.archiveCard.findUnique({ where: { id }, include: { images: { orderBy: { position: 'asc' } } } });
    if (!c || c.deletedAt) throw new NotFoundException('Không tìm thấy mẫu');
    return {
      card: {
        id: c.id,
        code: c.code,
        prefix: c.prefix,
        name: c.name,
        listName: c.listName,
        url: c.url,
        labels: c.labels,
        imageCount: c.imageCount,
        bytes: Number(c.bytes),
        importedAt: c.importedAt,
        images: c.images.map((i) => ({ id: i.id, name: i.name, mimeType: i.mimeType, bytes: i.bytes, width: i.width, height: i.height, isCover: i.isCover, url: imgUrl(i.id), thumbUrl: imgUrl(i.id, !!i.thumbKey) })),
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
    await this.prisma.$transaction([
      this.prisma.archiveImage.deleteMany({ where: { cardId: { in: cards.map((c) => c.id) } } }),
      this.prisma.archiveCard.updateMany({ where: { id: { in: cards.map((c) => c.id) } }, data: { deletedAt: new Date(), imageCount: 0, bytes: 0n, coverId: null } }),
    ]);
    await this.audit.record({ actorId: actor.id, action: 'archive.delete', targetType: 'archive_card', targetId: cards[0]!.id, meta: { count: cards.length, codes: cards.slice(0, 50).map((c) => c.code) } });
    return { deleted: cards.length };
  }

  removeMany(body: unknown, actor: AuthUser) {
    return this.remove(parseOrThrow(bulkSchema, body).ids, actor);
  }
}
