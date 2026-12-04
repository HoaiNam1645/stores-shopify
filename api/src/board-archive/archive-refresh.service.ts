import { BadRequestException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import sharp from 'sharp';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { parseOrThrow } from '../common/zod.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../uploads/storage.service.js';
import { AiImageClient, AiImageError } from './ai-image.client.js';
import { DEFAULT_COST_PER_IMAGE, refreshCost, refreshKeyOf, refreshPrompt, refreshSize, refreshThumbKeyOf } from './archive-refresh.js';

const PAGE = 48;
const THUMB_PX = 480;
/** Ảnh gửi AI: thu nhỏ cạnh dài về tối đa chừng này (đủ nét, file nhỏ). */
const INPUT_PX = 2560;
/** Bị giới hạn tốc độ mà AI không nói chờ bao lâu: chờ chừng này giây. */
const RATE_WAIT_S = 30;
const year = new Date().getFullYear();

const createSchema = z
  .object({
    ids: z.array(z.string().min(1).max(64)).min(1, 'Chọn ít nhất một mẫu').max(200, 'Tối đa 200 mẫu mỗi lần'),
    mode: z.enum(['year', 'clean', 'custom']),
    year: z.coerce.number().int().min(2000).max(2100).optional(),
    note: z.string().trim().max(1000).optional().transform((v) => v || undefined),
    /** Làm cả mẫu đã có bản AI (chờ duyệt / đã giữ); mặc định bỏ qua để không tốn phí lần nữa. */
    again: z.boolean().default(false),
    /** Chỉ khi làm một mẫu: các ảnh (ArchiveImage.id) của mẫu cần làm; bỏ trống = ảnh bìa. Ảnh đã chọn thì làm cả khi đã có bản AI. */
    images: z.array(z.string().min(1).max(64)).min(1, 'Chọn ít nhất một ảnh').max(50).optional(),
    /** Không chọn ảnh: all = mọi ảnh của mỗi mẫu (mặc định), cover = chỉ ảnh bìa. */
    scope: z.enum(['all', 'cover']).default('all'),
  })
  .superRefine((f, ctx) => {
    if (f.images && f.ids.length !== 1) ctx.addIssue({ code: 'custom', path: ['images'], message: 'Chỉ chọn ảnh khi làm một mẫu' });
    if (f.mode === 'year' && !f.year) ctx.addIssue({ code: 'custom', path: ['year'], message: 'Nhập năm mới' });
    if (f.mode === 'custom' && !f.note) ctx.addIssue({ code: 'custom', path: ['note'], message: 'Nhập yêu cầu cho AI' });
  });

const listSchema = z.object({
  /** queue = đang chờ / đang chạy; pending = xong, chờ duyệt; kept; rejected; failed. */
  state: z.enum(['', 'queue', 'pending', 'kept', 'rejected', 'failed']).default(''),
  q: z.string().trim().max(200).default(''),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

const idsSchema = z.object({ ids: z.array(z.string().min(1).max(64)).min(1, 'Chọn ít nhất một bản').max(500) });
const decideSchema = idsSchema.extend({ kept: z.boolean() });
const retrySchema = z.object({ note: z.string().trim().max(1000).optional() }).default({});
const retryFailedSchema = z.object({ ids: z.array(z.string().min(1).max(64)).max(500).optional() }).default({});

const archiveImg = (id: string, thumb = false) => `/api/board-archive/images/${id}${thumb ? '?size=thumb' : ''}`;
const refreshImg = (id: string, thumb = false) => `/api/board-archive/refresh/images/${id}${thumb ? '?size=thumb' : ''}`;

type Row = Prisma.ArchiveRefreshGetPayload<{ include: { card: { select: { code: true; name: true } } } }>;

/**
 * Làm mới mẫu Trello bằng AI sửa ảnh: mỗi mẫu đã chọn tạo một yêu cầu trên ảnh bìa, chạy nền theo hàng đợi
 * (song song ít), lưu ảnh kết quả cạnh ảnh gốc. Người dùng duyệt giữ / bỏ; mỗi mẫu giữ một bản.
 */
@Injectable()
export class ArchiveRefreshService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ArchiveRefreshService.name);
  private workers = 0;
  /** Hàng đợi tạm dừng (key sai, hết tiền…): không chạy bản mới cho tới khi bấm chạy tiếp. */
  private paused: { reason: string; at: Date } | null = null;
  /** Bị giới hạn tốc độ: chưa lấy bản mới trước thời điểm này. */
  private coolUntil = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly ai: AiImageClient,
    private readonly audit: AuditService,
  ) {}

  async onApplicationBootstrap() {
    // Bản đang chạy dở do khởi động lại: đưa về hàng đợi, chạy lại.
    await this.prisma.archiveRefresh.updateMany({ where: { status: 'RUNNING' }, data: { status: 'QUEUED', startedAt: null } });
    if (this.ai.configured) this.kick();
  }

  // ------------------------------------------------------------------ hàng đợi

  private kick() {
    const max = this.ai.configured && !this.paused ? this.ai.config().concurrency : 0;
    while (this.workers < max) {
      this.workers++;
      void this.worker()
        .catch((err) => this.logger.error(`Hàng đợi làm mới dừng do lỗi: ${(err as Error).message}`))
        .finally(() => this.workers--);
    }
  }

  /** Chờ hàng đợi chạy hết (test). */
  async waitIdle() {
    while (this.workers > 0) await new Promise((r) => setTimeout(r, 20));
  }

  private async worker() {
    for (;;) {
      if (this.paused) return;
      const wait = this.coolUntil - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      if (this.paused) return;
      const job = await this.claim();
      if (!job) return;
      try {
        await this.process(job);
      } catch (err) {
        await this.failed(job.id, err);
      }
    }
  }

  private async failed(id: string, err: unknown) {
    const msg = String((err as Error).message ?? err);
    const kind = err instanceof AiImageError ? err.kind : 'other';
    if (kind === 'rate' || kind === 'stop') {
      // Chưa làm được, không mất phí: trả bản về hàng đợi.
      await this.prisma.archiveRefresh.updateMany({ where: { id, status: 'RUNNING' }, data: { status: 'QUEUED', startedAt: null } });
      if (kind === 'rate') {
        const s = (err as AiImageError).retryAfter ?? RATE_WAIT_S;
        this.coolUntil = Math.max(this.coolUntil, Date.now() + s * 1000);
        this.logger.warn(`AI giới hạn tốc độ, chờ ${s} giây`);
      } else {
        this.paused = { reason: msg.slice(0, 500), at: new Date() };
        this.logger.error(`Tạm dừng làm mới: ${msg}`);
      }
      return;
    }
    this.logger.warn(`Làm mới ${id} lỗi: ${msg}`);
    await this.prisma.archiveRefresh.updateMany({ where: { id }, data: { status: 'FAILED', error: msg.slice(0, 500), finishedAt: new Date() } });
  }

  /** Lấy bản chờ lâu nhất và đánh dấu đang chạy (an toàn khi nhiều worker). */
  private async claim() {
    for (;;) {
      const next = await this.prisma.archiveRefresh.findFirst({ where: { status: 'QUEUED' }, orderBy: { createdAt: 'asc' } });
      if (!next) return null;
      const r = await this.prisma.archiveRefresh.updateMany({ where: { id: next.id, status: 'QUEUED' }, data: { status: 'RUNNING', startedAt: new Date() } });
      if (r.count) return next;
    }
  }

  private async process(job: { id: string; cardId: string; sourceId: string; prompt: string }) {
    const src = await this.prisma.archiveImage.findUnique({ where: { id: job.sourceId } });
    if (!src) throw new Error('Ảnh gốc không còn (mẫu đã bị xoá)');
    const input = await sharp(await this.storage.get(src.storageKey), { failOn: 'none' })
      .rotate()
      .resize({ width: INPUT_PX, height: INPUT_PX, fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer({ resolveWithObject: true });
    const { image: out, usage } = await this.ai.edit({ image: input.data, prompt: job.prompt, size: refreshSize(input.info.width, input.info.height) });
    const cost = usage ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, costUsd: refreshCost(usage) } : {};
    // Đã mất phí: ghi ngay, kể cả khi bước lưu ảnh sau đó lỗi.
    if (usage) {
      this.logger.log(`Làm mới ${job.id}: ${usage.inputTokens} token vào, ${usage.outputTokens} token ra, ${cost.costUsd!.toFixed(4)} USD`);
      await this.prisma.archiveRefresh.updateMany({ where: { id: job.id }, data: cost });
    }
    const img = sharp(out, { failOn: 'none' });
    const meta = await img.metadata();
    const png = meta.format === 'png' ? out : await img.png().toBuffer();
    const thumb = await sharp(png).resize({ width: THUMB_PX, height: THUMB_PX, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
    const key = refreshKeyOf(job.cardId, job.id);
    const thumbKey = refreshThumbKeyOf(job.cardId, job.id);
    await this.storage.put(key, png, 'image/png');
    await this.storage.put(thumbKey, thumb, 'image/webp');
    const r = await this.prisma.archiveRefresh.updateMany({
      where: { id: job.id },
      data: { status: 'DONE', storageKey: key, thumbKey, width: meta.width ?? null, height: meta.height ?? null, bytes: png.length, error: null, finishedAt: new Date() },
    });
    // Mẫu bị xoá trong lúc chạy: bỏ file vừa lưu.
    if (!r.count) await this.storage.delete([key, thumbKey]);
  }

  // ------------------------------------------------------------------ API

  /** Cấu hình, trạng thái hàng đợi, số bản theo trạng thái và chi phí đã tốn. */
  async summary() {
    const [byStatus, pending, kept, rejected, cost] = await Promise.all([
      this.prisma.archiveRefresh.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.archiveRefresh.count({ where: { status: 'DONE', kept: null } }),
      this.prisma.archiveRefresh.count({ where: { status: 'DONE', kept: true } }),
      this.prisma.archiveRefresh.count({ where: { status: 'DONE', kept: false } }),
      this.prisma.archiveRefresh.aggregate({ where: { costUsd: { not: null } }, _sum: { costUsd: true }, _count: { costUsd: true }, _avg: { costUsd: true } }),
    ]);
    const n = (s: string) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
    const measured = cost._count.costUsd;
    return {
      configured: this.ai.configured,
      model: this.ai.model,
      defaultYear: year + 1,
      paused: this.paused ? { reason: this.paused.reason, at: this.paused.at } : null,
      counts: { queued: n('QUEUED'), running: n('RUNNING'), pending, kept, rejected, failed: n('FAILED') },
      cost: {
        totalUsd: cost._sum.costUsd ?? 0,
        images: measured,
        /** Ước tính mỗi ảnh: trung bình các bản đã đo, chưa có thì lấy mức mặc định. */
        perImageUsd: measured ? cost._avg.costUsd! : DEFAULT_COST_PER_IMAGE,
        measured: measured > 0,
      },
    };
  }

  /** Chạy tiếp hàng đợi sau khi tạm dừng (đã sửa key / nạp tiền). */
  resume(actor: AuthUser) {
    this.ai.config();
    const was = this.paused;
    this.paused = null;
    this.coolUntil = 0;
    if (was) void this.audit.record({ actorId: actor.id, action: 'archive.refresh.resume', targetType: 'archive_card', targetId: '-', meta: { reason: was.reason } });
    this.kick();
    return { resumed: !!was };
  }

  /**
   * Tạo yêu cầu làm mới: mỗi ảnh một bản. Kèm images (một mẫu): các ảnh đã chọn; không kèm: mọi ảnh của từng mẫu
   * (scope=cover: chỉ ảnh bìa). Ảnh đang có bản chờ / đang chạy thì bỏ qua; ảnh đã có bản AI (chờ duyệt / đã giữ) cũng
   * bỏ qua, trừ khi again hoặc chọn đích danh ảnh.
   */
  async create(body: unknown, actor: AuthUser) {
    this.ai.config();
    const f = parseOrThrow(createSchema, body);
    const cards = await this.prisma.archiveCard.findMany({ where: { id: { in: f.ids }, deletedAt: null }, select: { id: true, coverId: true, code: true } });
    if (!cards.length) throw new NotFoundException('Không tìm thấy mẫu');
    let jobs: { cardId: string; sourceId: string; code: string }[];
    if (f.images) {
      const card = cards[0]!;
      const imgs = await this.prisma.archiveImage.findMany({ where: { id: { in: f.images }, cardId: card.id }, select: { id: true } });
      if (!imgs.length) throw new BadRequestException(['Ảnh đã chọn không thuộc mẫu này']);
      jobs = imgs.map((i) => ({ cardId: card.id, sourceId: i.id, code: card.code }));
    } else if (f.scope === 'cover') {
      const covers = new Set((await this.prisma.archiveImage.findMany({ where: { id: { in: cards.map((c) => c.coverId).filter((x): x is string => !!x) } }, select: { id: true } })).map((i) => i.id));
      jobs = cards.filter((c) => c.coverId && covers.has(c.coverId)).map((c) => ({ cardId: c.id, sourceId: c.coverId!, code: c.code }));
    } else {
      const code = new Map(cards.map((c) => [c.id, c.code] as const));
      const imgs = await this.prisma.archiveImage.findMany({ where: { cardId: { in: cards.map((c) => c.id) } }, orderBy: [{ cardId: 'asc' }, { position: 'asc' }], select: { id: true, cardId: true } });
      jobs = imgs.map((i) => ({ cardId: i.cardId, sourceId: i.id, code: code.get(i.cardId)! }));
    }
    const sources = jobs.map((j) => j.sourceId);
    const busy = new Set(
      (await this.prisma.archiveRefresh.findMany({ where: { sourceId: { in: sources }, status: { in: ['QUEUED', 'RUNNING'] } }, select: { sourceId: true } })).map((r) => r.sourceId),
    );
    // Ảnh đã có bản AI chờ duyệt / đã giữ: bỏ qua trừ khi chọn làm lại hoặc chọn đích danh ảnh (tránh tốn phí lần nữa).
    if (!f.again && !f.images) {
      for (const r of await this.prisma.archiveRefresh.findMany({ where: { sourceId: { in: sources }, status: 'DONE', OR: [{ kept: null }, { kept: true }] }, select: { sourceId: true } })) busy.add(r.sourceId);
    }
    const todo = jobs.filter((j) => !busy.has(j.sourceId));
    const prompt = refreshPrompt(f.mode, f.year ?? null, f.note ?? null);
    if (todo.length) {
      await this.prisma.archiveRefresh.createMany({
        data: todo.map((j) => ({ cardId: j.cardId, sourceId: j.sourceId, status: 'QUEUED', mode: f.mode, year: f.mode === 'year' ? f.year! : null, note: f.note ?? null, prompt, model: this.ai.model, createdById: actor.id })),
      });
      await this.audit.record({ actorId: actor.id, action: 'archive.refresh', targetType: 'archive_card', targetId: todo[0]!.cardId, meta: { count: todo.length, mode: f.mode, year: f.year ?? null, codes: [...new Set(todo.map((j) => j.code))].slice(0, 50) } });
      this.kick();
    }
    // Bỏ qua: ảnh đã chọn / ảnh của các mẫu (ảnh bìa: tính theo mẫu, kể cả mẫu không có ảnh bìa) chưa được đưa vào hàng đợi.
    return { queued: todo.length, skipped: Math.max(0, (f.images ? f.images.length : f.scope === 'cover' ? cards.length : jobs.length) - todo.length) };
  }

  private where(f: z.output<typeof listSchema>): Prisma.ArchiveRefreshWhereInput {
    const and: Prisma.ArchiveRefreshWhereInput[] = [{ card: { deletedAt: null } }];
    if (f.state === 'queue') and.push({ status: { in: ['QUEUED', 'RUNNING'] } });
    if (f.state === 'pending') and.push({ status: 'DONE', kept: null });
    if (f.state === 'kept') and.push({ status: 'DONE', kept: true });
    if (f.state === 'rejected') and.push({ status: 'DONE', kept: false });
    if (f.state === 'failed') and.push({ status: 'FAILED' });
    if (f.q) and.push({ card: { OR: [{ code: { contains: f.q, mode: 'insensitive' } }, { name: { contains: f.q, mode: 'insensitive' } }] } });
    return { AND: and };
  }

  private view(r: Row) {
    return {
      id: r.id,
      cardId: r.cardId,
      sourceId: r.sourceId,
      code: r.card.code,
      name: r.card.name,
      status: r.status,
      mode: r.mode,
      year: r.year,
      note: r.note,
      error: r.error,
      kept: r.kept,
      width: r.width,
      height: r.height,
      costUsd: r.costUsd,
      createdAt: r.createdAt,
      finishedAt: r.finishedAt,
      source: archiveImg(r.sourceId, true),
      sourceFull: archiveImg(r.sourceId),
      result: r.storageKey ? refreshImg(r.id, true) : null,
      resultFull: r.storageKey ? refreshImg(r.id) : null,
    };
  }

  /**
   * Danh sách theo mẫu: mỗi trang PAGE mẫu (mẫu có bản mới nhất lên trước), trả mọi bản của các mẫu đó,
   * trong mỗi mẫu xếp theo thứ tự ảnh. total = số bản, cards = số mẫu.
   */
  async list(query: unknown) {
    const f = parseOrThrow(listSchema, query);
    const where = this.where(f);
    const [groups, total] = await Promise.all([
      this.prisma.archiveRefresh.groupBy({ by: ['cardId'], where, _max: { createdAt: true }, orderBy: [{ _max: { createdAt: 'desc' } }, { cardId: 'asc' }] }),
      this.prisma.archiveRefresh.count({ where }),
    ]);
    const cardIds = groups.slice((f.page - 1) * PAGE, f.page * PAGE).map((g) => g.cardId);
    const rows = cardIds.length
      ? await this.prisma.archiveRefresh.findMany({ where: { AND: [where, { cardId: { in: cardIds } }] }, include: { card: { select: { code: true, name: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] })
      : [];
    const imgs = rows.length ? await this.prisma.archiveImage.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.sourceId))] } }, select: { id: true, position: true, isCover: true } }) : [];
    const img = new Map(imgs.map((i) => [i.id, i] as const));
    const order = new Map(cardIds.map((id, k) => [id, k] as const));
    const pos = (r: Row) => img.get(r.sourceId)?.position ?? Number.MAX_SAFE_INTEGER;
    // Ổn định: sort giữ thứ tự mới → cũ khi cùng mẫu cùng ảnh.
    rows.sort((a, b) => order.get(a.cardId)! - order.get(b.cardId)! || pos(a) - pos(b));
    return {
      items: rows.map((r) => ({ ...this.view(r), position: img.get(r.sourceId)?.position ?? null, isCover: img.get(r.sourceId)?.isCover ?? false })),
      total,
      cards: groups.length,
      page: f.page,
      pages: Math.max(1, Math.ceil(groups.length / PAGE)),
    };
  }

  /** Các bản đã xong của một mẫu (xem trong chi tiết mẫu). */
  async ofCard(cardId: string) {
    const rows = await this.prisma.archiveRefresh.findMany({ where: { cardId }, include: { card: { select: { code: true, name: true } } }, orderBy: { createdAt: 'desc' }, take: 20 });
    return rows.map((r) => this.view(r));
  }

  /** Giữ / bỏ các bản đã xong. Giữ một bản thì bản đang giữ khác của cùng ảnh gốc chuyển thành bỏ. */
  async decide(body: unknown, actor: AuthUser) {
    const f = parseOrThrow(decideSchema, body);
    const rows = await this.prisma.archiveRefresh.findMany({ where: { id: { in: f.ids }, status: 'DONE', card: { deletedAt: null } }, select: { id: true, cardId: true, sourceId: true } });
    if (!rows.length) throw new NotFoundException('Không tìm thấy bản làm mới đã xong');
    // Nhiều bản cùng ảnh gốc cùng được giữ: giữ một bản.
    const chosen = f.kept ? [...new Map(rows.map((r) => [r.sourceId, r] as const)).values()] : rows;
    const now = new Date();
    await this.prisma.$transaction([
      ...(f.kept ? [this.prisma.archiveRefresh.updateMany({ where: { sourceId: { in: chosen.map((r) => r.sourceId) }, kept: true, id: { notIn: chosen.map((r) => r.id) } }, data: { kept: false, decidedAt: now } })] : []),
      this.prisma.archiveRefresh.updateMany({ where: { id: { in: chosen.map((r) => r.id) } }, data: { kept: f.kept, decidedAt: now } }),
    ]);
    await this.audit.record({ actorId: actor.id, action: f.kept ? 'archive.refresh.keep' : 'archive.refresh.reject', targetType: 'archive_card', targetId: chosen[0]!.cardId, meta: { count: chosen.length } });
    return { updated: chosen.length, kept: f.kept };
  }

  /** Làm lại một bản (đã xong hoặc lỗi) với cùng yêu cầu, có thể kèm ghi chú mới. Bản cũ chưa duyệt chuyển thành bỏ. */
  async retry(id: string, body: unknown, actor: AuthUser) {
    this.ai.config();
    const f = parseOrThrow(retrySchema, body ?? {});
    const old = await this.prisma.archiveRefresh.findUnique({ where: { id }, include: { card: { select: { deletedAt: true, code: true } } } });
    if (!old || old.card.deletedAt) throw new NotFoundException('Không tìm thấy bản làm mới');
    if (old.status === 'QUEUED' || old.status === 'RUNNING') throw new BadRequestException(['Bản này đang chạy']);
    if (await this.prisma.archiveRefresh.count({ where: { sourceId: old.sourceId, status: { in: ['QUEUED', 'RUNNING'] } } })) throw new BadRequestException(['Ảnh này đang có bản chờ làm']);
    const note = f.note !== undefined ? f.note || null : old.note;
    const mode = old.mode as 'year' | 'clean' | 'custom';
    if (mode === 'custom' && !note) throw new BadRequestException(['Nhập yêu cầu cho AI']);
    const row = await this.prisma.archiveRefresh.create({
      data: { cardId: old.cardId, sourceId: old.sourceId, status: 'QUEUED', mode, year: old.year, note, prompt: refreshPrompt(mode, old.year, note), model: this.ai.model, createdById: actor.id },
      include: { card: { select: { code: true, name: true } } },
    });
    if (old.status === 'DONE' && old.kept === null) await this.prisma.archiveRefresh.update({ where: { id }, data: { kept: false, decidedAt: new Date() } });
    // Bản lỗi không có ảnh: thay bằng bản mới để mục “Lỗi” không còn nó.
    if (old.status === 'FAILED') await this.prisma.archiveRefresh.deleteMany({ where: { id, status: 'FAILED' } });
    await this.audit.record({ actorId: actor.id, action: 'archive.refresh.retry', targetType: 'archive_card', targetId: old.cardId, meta: { code: old.card.code, from: id } });
    this.kick();
    return { item: this.view(row) };
  }

  /** Làm lại hàng loạt các bản lỗi (đã chọn, hoặc tất cả). Mỗi ảnh gốc làm lại bản lỗi mới nhất; ảnh đang có bản chờ thì bỏ qua. */
  async retryFailed(body: unknown, actor: AuthUser) {
    this.ai.config();
    const f = parseOrThrow(retryFailedSchema, body ?? {});
    const rows = await this.prisma.archiveRefresh.findMany({
      where: { status: 'FAILED', card: { deletedAt: null }, ...(f.ids ? { id: { in: f.ids } } : {}) },
      orderBy: { createdAt: 'desc' },
    });
    const latest = [...new Map(rows.map((r) => [r.sourceId, r] as const).reverse()).values()];
    const busy = new Set(
      (await this.prisma.archiveRefresh.findMany({ where: { sourceId: { in: latest.map((r) => r.sourceId) }, status: { in: ['QUEUED', 'RUNNING'] } }, select: { sourceId: true } })).map((r) => r.sourceId),
    );
    const todo = latest.filter((r) => !busy.has(r.sourceId));
    if (todo.length) {
      await this.prisma.$transaction([
        this.prisma.archiveRefresh.createMany({
          data: todo.map((r) => ({ cardId: r.cardId, sourceId: r.sourceId, status: 'QUEUED', mode: r.mode, year: r.year, note: r.note, prompt: refreshPrompt(r.mode as 'year' | 'clean' | 'custom', r.year, r.note), model: this.ai.model, createdById: actor.id })),
        }),
        this.prisma.archiveRefresh.deleteMany({ where: { sourceId: { in: todo.map((r) => r.sourceId) }, status: 'FAILED', id: { in: rows.map((r) => r.id) } } }),
      ]);
      await this.audit.record({ actorId: actor.id, action: 'archive.refresh.retry', targetType: 'archive_card', targetId: todo[0]!.cardId, meta: { count: todo.length, failed: true } });
      this.kick();
    }
    return { queued: todo.length, skipped: latest.length - todo.length };
  }

  /** Huỷ các bản còn chờ (chưa chạy). */
  async cancel(body: unknown, actor: AuthUser) {
    const f = parseOrThrow(idsSchema, body);
    const r = await this.prisma.archiveRefresh.deleteMany({ where: { id: { in: f.ids }, status: 'QUEUED' } });
    if (r.count) await this.audit.record({ actorId: actor.id, action: 'archive.refresh.cancel', targetType: 'archive_card', targetId: f.ids[0]!, meta: { count: r.count } });
    return { cancelled: r.count };
  }

  async image(id: string, thumb: boolean) {
    const r = await this.prisma.archiveRefresh.findUnique({ where: { id }, include: { card: { select: { deletedAt: true, code: true } } } });
    if (!r || r.card.deletedAt || !r.storageKey) throw new NotFoundException('Không tìm thấy ảnh');
    const useThumb = thumb && !!r.thumbKey;
    const src = await this.prisma.archiveImage.findUnique({ where: { id: r.sourceId }, select: { position: true } });
    const name = [r.card.code, src ? String(src.position + 1) : null, r.year ? String(r.year) : null].filter(Boolean).join('-');
    return { body: await this.storage.get(useThumb ? r.thumbKey! : r.storageKey), mimeType: useThumb ? 'image/webp' : 'image/png', name: `${name}.png` };
  }

  /** Xoá file và bản làm mới của các mẫu (khi xoá mẫu). */
  async removeForCards(cardIds: string[]) {
    const rows = await this.prisma.archiveRefresh.findMany({ where: { cardId: { in: cardIds } }, select: { storageKey: true, thumbKey: true } });
    const keys = rows.flatMap((r) => [r.storageKey, r.thumbKey].filter((k): k is string => !!k));
    for (let i = 0; i < keys.length; i += 500) await this.storage.delete(keys.slice(i, i + 500));
    await this.prisma.archiveRefresh.deleteMany({ where: { cardId: { in: cardIds } } });
  }
}
