import { HttpException, Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import type { ListingBatchItem } from '@prisma/client';
import type { AuthUser } from '../auth/auth.types.js';
import { APP_ENV, type AppEnv } from '../common/env.js';
import { IdeasPublishService, priceRuleSchema } from '../ideas/ideas-publish.service.js';
import { ListingsService } from '../listings/listings.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BatchesService } from './batches.service.js';

const TICK_MS = 1500;
/** Chuẩn bị song song ít: mỗi sản phẩm tải tới vài chục ảnh và gọi Feline (60 request/phút). */
const CONCURRENCY = 2;

class ItemError extends Error {}

/** Lỗi đọc được cho người dùng: thông báo của BadRequest (mảng) hoặc lỗi thường. */
export function errorText(err: unknown): string {
  if (err instanceof HttpException) {
    const m = (err.getResponse() as { message?: string | string[] }).message ?? err.message;
    return ([] as string[]).concat(m).join('. ');
  }
  return (err as Error).message || 'Lỗi không xác định';
}

/**
 * Hàng đợi chuẩn bị của lô đăng (bảng listing_batch_items, status PENDING):
 * tải ảnh TikTok, khớp template, tạo lượt đăng → lượt đăng vào hàng đợi đăng (PublishRunner).
 * Nhận việc nguyên tử; khởi động lại thì việc đang PREPARING quay về PENDING (chạy lại an toàn:
 * ảnh dùng lại theo nội dung, lượt đăng chỉ tạo khi bước cuối thành công).
 */
@Injectable()
export class BatchRunner implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BatchRunner.name);
  private timer: NodeJS.Timeout | null = null;
  private readonly active = new Set<Promise<void>>();
  private stopping = false;

  constructor(
    @Inject(APP_ENV) private readonly env: AppEnv,
    private readonly prisma: PrismaService,
    private readonly batches: BatchesService,
    private readonly ideasPublish: IdeasPublishService,
    private readonly listings: ListingsService,
  ) {}

  async onApplicationBootstrap() {
    if (!this.env.publishWorker) return;
    const r = await this.prisma.listingBatchItem.updateMany({ where: { status: 'PREPARING' }, data: { status: 'PENDING' } });
    if (r.count) this.logger.warn(`${r.count} sản phẩm của lô đăng đang chuẩn bị dở được chạy lại`);
    this.timer = setInterval(() => void this.tick(), TICK_MS);
  }

  async onModuleDestroy() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await Promise.allSettled(this.active);
  }

  private async tick() {
    while (!this.stopping && this.active.size < CONCURRENCY) {
      const item = await this.claim();
      if (!item) return;
      const p = this.process(item).finally(() => this.active.delete(p));
      this.active.add(p);
    }
  }

  /** Chuẩn bị hết hàng đợi tuần tự (test). */
  async drain(): Promise<number> {
    let n = 0;
    for (let i = await this.claim(); i; i = await this.claim()) {
      await this.process(i);
      n++;
    }
    return n;
  }

  private async claim(): Promise<ListingBatchItem | null> {
    for (let i = 0; i < 5; i++) {
      const next = await this.prisma.listingBatchItem.findFirst({ where: { status: 'PENDING' }, orderBy: [{ createdAt: 'asc' }, { position: 'asc' }] });
      if (!next) return null;
      const r = await this.prisma.listingBatchItem.updateMany({ where: { id: next.id, status: 'PENDING' }, data: { status: 'PREPARING', attempts: { increment: 1 } } });
      if (r.count) return { ...next, status: 'PREPARING' };
    }
    return null;
  }

  private async process(item: ListingBatchItem): Promise<void> {
    try {
      const batch = await this.prisma.listingBatch.findUniqueOrThrow({ where: { id: item.batchId }, include: { createdBy: true } });
      const u = batch.createdBy;
      if (!u || u.status !== 'ACTIVE') throw new ItemError('Người tạo lô không còn hoạt động');
      const templateId = item.templateId ?? batch.templateId;
      if (!templateId) throw new ItemError('Template của sản phẩm đã bị xoá');
      const actor: AuthUser = { id: u.id, email: u.email, name: u.name, role: u.role, mustChangePassword: false };

      const prep = await this.ideasPublish.prepare(item.ideaStoreId, item.ideaProductId, actor);
      if (!prep.images.length) throw new ItemError(prep.warnings.join('. ') || 'Sản phẩm không có ảnh');
      const { input } = await this.batches.buildInput(
        {
          templateId,
          storeIds: batch.storeIds,
          status: batch.status,
          descriptionSource: batch.descriptionSource,
          priceSource: batch.priceSource === 'TIKTOK' ? 'TIKTOK' : 'TEMPLATE',
          priceRule: priceRuleSchema.parse(batch.priceRule ?? undefined),
        },
        { storeId: item.ideaStoreId, productId: item.ideaProductId, title: item.title },
        actor,
        prep.images.map((i) => ({ uploadId: i.upload.id, tiktokValue: i.tiktokValue })),
      );
      const listing = await this.listings.create(input, actor, { batchId: batch.id });
      const note = prep.warnings.length ? prep.warnings.join('. ') : null;
      await this.prisma.listingBatchItem.update({ where: { id: item.id }, data: { status: 'CREATED', listingId: listing.id, error: note } });
    } catch (err) {
      if (!(err instanceof ItemError || err instanceof HttpException)) this.logger.error(`Lỗi chuẩn bị ${item.id}`, err as Error);
      await this.prisma.listingBatchItem.update({ where: { id: item.id }, data: { status: 'FAILED', error: errorText(err).slice(0, 2000) } });
    }
  }
}
