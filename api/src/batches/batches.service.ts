import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { ListingBatch, ListingBatchItem, ListingTarget } from '@prisma/client';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { parseOrThrow } from '../common/zod.js';
import { cleanIdeaTitle, planImages } from '../ideas/idea-publish.js';
import { IdeasPublishService, priceRuleSchema, priceSourceSchema } from '../ideas/ideas-publish.service.js';
import type { PriceRule } from '../ideas/idea-publish.js';
import { IdeasService } from '../ideas/ideas.service.js';
import { LIST_IDEAS_STORE, platformOf } from '../ideas/list-idea-source.js';
import { listingInputSchema, MAX_IMAGES, type ListingInput } from '../listings/listing-input.js';
import { ListingsService, targetView } from '../listings/listings.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TemplatesService } from '../templates/templates.service.js';

/** Số sản phẩm tối đa mỗi lô (bản đầu). */
export const MAX_BATCH = 50;

const settings = {
  /** Template chung cho cả lô; bỏ trống = tự nhận diện từng sản phẩm. */
  templateId: z.string().uuid('Chọn template').optional(),
  storeIds: z.array(z.string().uuid()).min(1, 'Chọn ít nhất một store').max(50),
  status: z.enum(['DRAFT', 'ACTIVE']).default('DRAFT'),
  descriptionSource: z.enum(['TIKTOK', 'TEMPLATE']).default('TIKTOK'),
  priceSource: priceSourceSchema,
  priceRule: priceRuleSchema,
};
const title = z.string().trim().min(1, 'Nhập tên sản phẩm').max(255, 'Tên sản phẩm tối đa 255 ký tự');

const reviewSchema = z.object({
  ...settings,
  storeId: z.number().int().min(0),
  productId: z.string().trim().min(1).max(64),
  /** Tên đã sửa ở bảng xem lại; trống = tên TikTok đã làm sạch. */
  title: title.optional(),
});

const createSchema = z.object({
  ...settings,
  items: z
    .array(
      z.object({
        storeId: z.number().int().min(0),
        productId: z.string().trim().min(1).max(64),
        title,
        /** Template của sản phẩm này (đã xem lại); trống = template chung của lô. */
        templateId: z.string().uuid().optional(),
      }),
    )
    .min(1, 'Chọn ít nhất một sản phẩm')
    .max(MAX_BATCH, `Tối đa ${MAX_BATCH} sản phẩm mỗi lô`),
});

export type BatchSettings = Pick<ListingBatch, 'templateId' | 'storeIds' | 'status' | 'descriptionSource'>;

/** Ảnh giả cho bước xem lại: kiểm tra chỉ cần số ảnh và giá trị gán, chưa cần tải ảnh. */
const placeholderId = (i: number) => `00000000-0000-4000-8000-${i.toString(16).padStart(12, '0')}`;

export type BatchItemState = 'pending' | 'preparing' | 'failed' | 'publishing' | 'done' | 'publish_failed';

function itemState(item: ListingBatchItem, targets: Pick<ListingTarget, 'status'>[]): BatchItemState {
  if (item.status === 'PENDING') return 'pending';
  if (item.status === 'PREPARING') return 'preparing';
  if (item.status === 'FAILED') return 'failed';
  if (targets.some((t) => t.status === 'QUEUED' || t.status === 'RUNNING')) return 'publishing';
  if (targets.length && targets.every((t) => t.status === 'SUCCEEDED')) return 'done';
  return 'publish_failed';
}

function thumbOf(input: unknown): string | null {
  const id = (input as { images?: { uploadId?: string }[] } | undefined)?.images?.[0]?.uploadId;
  return id ? `/api/uploads/${id}` : null;
}

function counts(states: BatchItemState[]) {
  const n = (...s: BatchItemState[]) => states.filter((x) => s.includes(x)).length;
  const running = n('pending', 'preparing', 'publishing');
  return { total: states.length, done: n('done'), failed: n('failed', 'publish_failed'), running, finished: running === 0 };
}

@Injectable()
export class BatchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ideas: IdeasService,
    private readonly ideasPublish: IdeasPublishService,
    private readonly listings: ListingsService,
    private readonly templates: TemplatesService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Input lượt đăng cho một sản phẩm Ideas theo cấu hình lô.
   * images: ảnh đã tải (khi tạo thật) hoặc null để dùng ảnh giả (khi xem lại).
   */
  async buildInput(
    cfg: { templateId: string; storeIds: string[]; status: 'DRAFT' | 'ACTIVE'; descriptionSource: string; priceSource: 'TIKTOK' | 'TEMPLATE'; priceRule: PriceRule },
    idea: { storeId: number; productId: string; title?: string },
    actor: AuthUser,
    images: { uploadId: string; tiktokValue: string | null }[] | null,
  ) {
    const d = await this.ideas.detail(idea.storeId, idea.productId);
    const m = await this.ideasPublish.match(idea.storeId, idea.productId, { templateId: cfg.templateId, priceSource: cfg.priceSource, priceRule: cfg.priceRule }, actor);
    const reviewSource = await this.ideasPublish.reviewSource(idea.storeId, idea.productId, d.title);
    const planned = planImages(d).slice(0, MAX_IMAGES);
    const list = images ?? planned.map((p, i) => ({ uploadId: placeholderId(i), tiktokValue: p.tiktokValue }));
    const input: ListingInput = listingInputSchema.parse({
      templateId: cfg.templateId,
      title: idea.title ?? cleanIdeaTitle(d.title),
      status: cfg.status,
      storeIds: cfg.storeIds,
      excluded: m.excluded,
      variants: m.variants,
      images: list.map((i) => ({ uploadId: i.uploadId, alt: '', ...(i.tiktokValue && m.imageOptions[i.tiktokValue] ? m.imageOptions[i.tiktokValue] : {}) })),
      descriptionHtml: cfg.descriptionSource === 'TIKTOK' ? d.descriptionHtml || null : null,
      source: { platform: platformOf(idea.storeId), storeId: idea.storeId, productId: idea.productId },
      reviews: reviewSource ? { enabled: true, sourceProductId: reviewSource.productId, sourceTitle: reviewSource.title, available: reviewSource.available } : null,
    });
    return { input, detail: d, match: m, imageCount: planned.length };
  }

  /**
   * Xem lại một dòng của lô: template (chọn tay, chung của lô, hoặc tự nhận diện), biến thể, giá,
   * kiểm tra, trùng. Gọi từng dòng để bảng hiện dần.
   */
  async review(body: unknown, actor: AuthUser) {
    const b = parseOrThrow(reviewSchema, body);
    const templates = await this.ideasPublish.usableTemplates();
    const suggestion = await this.ideasPublish.suggest(b.storeId, b.productId, templates);
    const templateId = b.templateId ?? suggestion.templateId;
    const suggestionView = {
      templateId: suggestion.templateId,
      confidence: suggestion.confidence,
      summary: suggestion.summary,
      candidates: suggestion.candidates.map((c) => ({ templateId: c.templateId, code: c.code, name: c.name, covered: c.covered, total: c.total, reasons: c.reasons, blockers: c.blockers })),
    };
    if (!templateId) {
      // Không đủ chắc để tự chọn: người đăng chọn template cho dòng này.
      const detail = await this.ideas.detail(b.storeId, b.productId);
      return {
        storeId: b.storeId,
        productId: b.productId,
        templateId: null,
        suggestion: suggestionView,
        title: b.title ?? cleanIdeaTitle(detail.title),
        originalTitle: detail.title,
        image: detail.images[0] ?? null,
        imageCount: planImages(detail).slice(0, MAX_IMAGES).length,
        variantCount: 0,
        templateVariantCount: 0,
        priceMin: null,
        priceMax: null,
        tiktokUnmatched: [],
        matchWarnings: [],
        pricing: { source: b.priceSource, priced: 0, unpriced: 0, merged: 0 },
        reviewSource: await this.ideasPublish.reviewSource(b.storeId, b.productId, detail.title),
        checks: [],
        duplicate: [],
        errors: 0,
      };
    }
    const { input, detail, match, imageCount } = await this.buildInput({ ...b, templateId }, b, actor, null);
    const r = await this.listings.dryRun(input, actor);
    const issues = r.checks.filter((c) => c.level !== 'ok');
    return {
      storeId: b.storeId,
      productId: b.productId,
      templateId,
      suggestion: suggestionView,
      title: input.title,
      originalTitle: detail.title,
      image: detail.images[0] ?? null,
      imageCount,
      variantCount: r.summary.variantCount,
      templateVariantCount: match.templateVariantCount,
      priceMin: r.summary.priceMin,
      priceMax: r.summary.priceMax,
      tiktokUnmatched: match.tiktokUnmatched,
      matchWarnings: match.warnings,
      pricing: { source: match.pricing.source, priced: match.pricing.priced, unpriced: match.pricing.unpriced.length, merged: match.pricing.merged },
      reviewSource: input.reviews,
      checks: issues,
      duplicate: issues.filter((c) => c.id.startsWith('dup-')).map((c) => c.message),
      errors: issues.filter((c) => c.level === 'error').length,
    };
  }

  async create(body: unknown, actor: AuthUser) {
    const b = parseOrThrow(createSchema, body);
    const missingTpl = b.items.filter((i) => !(i.templateId ?? b.templateId));
    if (missingTpl.length) throw new BadRequestException([`${missingTpl.length} sản phẩm chưa chọn template (ví dụ “${missingTpl[0]!.title}”)`]);
    const tplIds = [...new Set(b.items.map((i) => (i.templateId ?? b.templateId)!))];
    const tpls = await Promise.all(tplIds.map((id) => this.templates.get(id, actor)));
    const archived = tpls.filter((t) => t.status !== 'ACTIVE');
    if (archived.length) throw new BadRequestException([`Template ${archived.map((t) => t.code).join(', ')} đã lưu trữ, không dùng để đăng được`]);
    const stores = await this.listings.assertStores(b.storeIds, actor);
    const keys = b.items.map((i) => `${i.storeId}:${i.productId}`);
    if (new Set(keys).size !== keys.length) throw new BadRequestException(['Có sản phẩm bị chọn hai lần']);
    const tiktok = b.items.filter((i) => i.storeId !== LIST_IDEAS_STORE);
    const listIds = b.items.filter((i) => i.storeId === LIST_IDEAS_STORE).map((i) => i.productId);
    const rows = [
      ...(tiktok.length
        ? await this.prisma.ideaProduct.findMany({ where: { OR: tiktok.map((i) => ({ storeId: i.storeId, productId: i.productId })) }, select: { storeId: true, productId: true, image: true } })
        : []),
      ...(listIds.length
        ? (await this.prisma.listIdeaProduct.findMany({ where: { listingId: { in: listIds } }, select: { listingId: true, image: true } })).map((r) => ({ storeId: LIST_IDEAS_STORE, productId: r.listingId, image: r.image }))
        : []),
    ];
    const byKey = new Map(rows.map((r) => [`${r.storeId}:${r.productId}`, r]));
    const missing = keys.filter((k) => !byKey.has(k));
    if (missing.length) throw new BadRequestException([`${missing.length} sản phẩm không còn trong Ideas / List Ideas (thử đồng bộ lại)`]);

    const single = tpls.length === 1 ? tpls[0]! : null;
    const batch = await this.prisma.listingBatch.create({
      data: {
        templateId: single?.id ?? null,
        templateName: single?.name ?? `${tpls.length} template: ${tpls.map((t) => t.code).join(', ')}`.slice(0, 255),
        storeIds: stores.map((s) => s.id),
        status: b.status,
        descriptionSource: b.descriptionSource,
        priceSource: b.priceSource,
        priceRule: b.priceRule,
        total: b.items.length,
        createdById: actor.id,
        items: {
          create: b.items.map((i, position) => ({
            position,
            ideaStoreId: i.storeId,
            ideaProductId: i.productId,
            title: i.title,
            templateId: (i.templateId ?? b.templateId)!,
            image: byKey.get(`${i.storeId}:${i.productId}`)!.image,
          })),
        },
      },
    });
    await this.audit.record({
      actorId: actor.id,
      action: 'batch.create',
      targetType: 'listing_batch',
      targetId: batch.id,
      meta: { templates: tpls.map((t) => t.code), stores: stores.map((s) => s.domain), items: b.items.length, status: b.status, price: b.priceSource, rule: b.priceRule },
    });
    return this.view(batch.id, actor);
  }

  private async getOwned(id: string, actor: AuthUser) {
    const b = await this.prisma.listingBatch.findUnique({ where: { id }, include: { createdBy: { select: { id: true, name: true } } } });
    if (!b || (actor.role !== 'ADMIN' && b.createdById !== actor.id)) throw new NotFoundException('Không tìm thấy lô đăng');
    return b;
  }

  async view(id: string, actor: AuthUser) {
    const b = await this.getOwned(id, actor);
    const items = await this.prisma.listingBatchItem.findMany({ where: { batchId: id }, orderBy: { position: 'asc' }, include: { template: { select: { code: true, name: true } } } });
    const listings = await this.prisma.listing.findMany({ where: { batchId: id }, include: { targets: { orderBy: { createdAt: 'asc' } } } });
    const byId = new Map(listings.map((l) => [l.id, l]));
    const views = items.map((i) => {
      const l = i.listingId ? byId.get(i.listingId) : undefined;
      const targets = l?.targets ?? [];
      return {
        id: i.id,
        position: i.position,
        ideaStoreId: i.ideaStoreId,
        ideaProductId: i.ideaProductId,
        title: l?.title ?? i.title,
        template: i.template ? { id: i.templateId, code: i.template.code, name: i.template.name } : null,
        // Ảnh đã lưu ở Macor (bền); link TikTok có chữ ký hết hạn nên chỉ dùng khi chưa có lượt đăng.
        image: thumbOf(l?.input) ?? i.image,
        status: i.status,
        state: itemState(i, targets),
        error: i.error,
        listingId: i.listingId,
        variantCount: l?.variantCount ?? null,
        targets: targets.map(targetView).map((t) => ({ id: t.id, storeName: t.storeName, status: t.status, error: t.error, adminUrl: t.adminUrl })),
      };
    });
    const stores = await this.prisma.store.findMany({ where: { id: { in: b.storeIds } }, select: { id: true, name: true } });
    return {
      batch: {
        id: b.id,
        templateId: b.templateId,
        templateName: b.templateName,
        stores: b.storeIds.map((sid) => stores.find((s) => s.id === sid)?.name ?? 'Store đã xoá'),
        status: b.status,
        descriptionSource: b.descriptionSource,
        priceSource: b.priceSource,
        priceRule: b.priceRule,
        createdBy: b.createdBy,
        createdAt: b.createdAt,
        counts: counts(views.map((v) => v.state)),
        items: views,
      },
    };
  }

  /** Lô gần đây (User: của mình; Admin: tất cả). */
  async list(actor: AuthUser) {
    const batches = await this.prisma.listingBatch.findMany({
      where: actor.role === 'ADMIN' ? {} : { createdById: actor.id },
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: {
        createdBy: { select: { name: true } },
        items: { select: { status: true, listingId: true } },
        listings: { select: { id: true, targets: { select: { status: true } } } },
      },
    });
    return batches.map((b) => {
      const byId = new Map(b.listings.map((l) => [l.id, l.targets]));
      const states = b.items.map((i) => itemState(i as ListingBatchItem, (i.listingId && byId.get(i.listingId)) || []));
      return { id: b.id, templateName: b.templateName, status: b.status, total: b.total, createdBy: b.createdBy?.name ?? null, createdAt: b.createdAt, counts: counts(states) };
    });
  }

  /** Thử lại mọi sản phẩm lỗi: lỗi lúc chuẩn bị thì chuẩn bị lại; lỗi lúc đăng thì đăng lại store lỗi. */
  async retry(id: string, actor: AuthUser) {
    await this.getOwned(id, actor);
    const prep = await this.prisma.listingBatchItem.updateMany({ where: { batchId: id, status: 'FAILED' }, data: { status: 'PENDING', error: null } });
    const failed = await this.prisma.listingTarget.findMany({ where: { listing: { batchId: id }, status: 'FAILED' }, select: { id: true, listingId: true } });
    let publish = 0;
    for (const t of failed) {
      try {
        await this.listings.retry(t.listingId, t.id, {}, actor);
        publish++;
      } catch {
        // Store bị xoá hoặc mất quyền: giữ lỗi, người dùng thấy trong lượt đăng.
      }
    }
    if (prep.count + publish === 0) throw new BadRequestException(['Không có sản phẩm lỗi để thử lại']);
    return { ...(await this.view(id, actor)), retried: { prepare: prep.count, publish } };
  }
}
