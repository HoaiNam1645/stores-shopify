import { BadRequestException, HttpException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { StoreAccessService } from '../access/store-access.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { parseOrThrow } from '../common/zod.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ReviewMatcher, type MatchedReviewSource } from '../list-ideas/review-matcher.js';
import { TemplatesService } from '../templates/templates.service.js';
import { uploadView, UploadsService, type UploadView } from '../uploads/uploads.service.js';
import { MAX_IMAGES } from '../listings/listing-input.js';
import { IdeaImageFetcher } from './idea-images.fetcher.js';
import { cleanIdeaTitle, DEFAULT_COMPARE, imageKey, matchTemplate, NO_RULE, planImages, priceWithRule } from './idea-publish.js';
import { IdeasService } from './ideas.service.js';
import { platformOf } from './list-idea-source.js';
import { suggestTemplate, type SuggestTemplate, type TemplateSuggestion } from './template-suggest.js';

export const priceRuleSchema = z
  .object({
    mode: z.enum(['none', 'percent', 'amount']).default('none'),
    value: z.number().min(-90, 'Giảm tối đa 90%').max(1000, 'Tăng tối đa 1000').default(0),
    round99: z.boolean().default(false),
    compare: z
      .object({
        mode: z.enum(['multiply', 'tiktok', 'none']).default('multiply'),
        factor: z.number().min(1.01, 'Hệ số giá gạch phải lớn hơn 1').max(5, 'Hệ số giá gạch tối đa 5').default(1.3),
      })
      .default(DEFAULT_COMPARE),
  })
  .default(NO_RULE);

/** Giá khi đăng từ Ideas: TIKTOK = giá TikTok từng biến thể (mặc định); TEMPLATE = giá template. */
export const priceSourceSchema = z.enum(['TIKTOK', 'TEMPLATE']).default('TIKTOK');

const matchSchema = z.object({
  templateId: z.string().uuid('Chọn template'),
  priceSource: priceSourceSchema,
  priceRule: priceRuleSchema,
});

/** Số ảnh tải song song từ CDN TikTok. */
const DOWNLOAD_CONCURRENCY = 4;

export interface PublishedInfo {
  /** Số lượt đăng (sản phẩm Macor) lấy sản phẩm này làm mẫu. */
  listings: number;
  /** Store đã đăng xong. */
  stores: string[];
  /** Đang chờ hoặc đang đăng. */
  running: boolean;
  lastAt: Date;
}

export const ideaKey = (storeId: number, productId: string) => `${storeId}:${productId}`;

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = Array.from({ length: items.length });
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!, i);
      }
    }),
  );
  return out;
}

/** Chuẩn bị đăng sản phẩm Ideas lên Shopify: tên, mô tả, ảnh (tải về storage), khớp option với template. */
@Injectable()
export class IdeasPublishService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ideas: IdeasService,
    private readonly templates: TemplatesService,
    private readonly uploads: UploadsService,
    private readonly fetcher: IdeaImageFetcher,
    private readonly access: StoreAccessService,
    private readonly reviewMatcher: ReviewMatcher,
  ) {}

  async reviewSource(storeId: number, productId: string, title?: string): Promise<MatchedReviewSource | null> {
    const p = title ? null : await this.ideas.detail(storeId, productId);
    const productTitle = title ?? p!.title;
    return storeId === 0 ? this.reviewMatcher.direct(productId, productTitle) : this.reviewMatcher.find(productTitle);
  }

  /**
   * Lượt đăng trên store người xem được thấy (Admin: mọi store; User: store được gán).
   * User không được biết sản phẩm đã đăng lên store của người khác.
   */
  private async visibleTargets(actor: AuthUser): Promise<Prisma.ListingTargetWhereInput> {
    if (actor.role === 'ADMIN') return {};
    const stores = await this.prisma.store.findMany({ where: this.access.storeFilter(actor), select: { id: true } });
    return { storeId: { in: stores.map((s) => s.id) } };
  }

  /** Lượt đăng đã dùng các sản phẩm Ideas này làm mẫu, theo khoá "store:product" (chỉ store người xem thấy). */
  async publishedFor(keys: { storeId: number; productId: string }[], actor: AuthUser): Promise<Map<string, PublishedInfo>> {
    const map = new Map<string, PublishedInfo>();
    if (!keys.length) return map;
    const visible = await this.visibleTargets(actor);
    const rows = await this.prisma.listing.findMany({
      where: { OR: keys.map((k) => ({ sourcePlatform: platformOf(k.storeId), sourceStoreId: k.storeId, sourceProductId: k.productId })), targets: { some: visible } },
      select: { sourceStoreId: true, sourceProductId: true, createdAt: true, targets: { where: visible, select: { storeName: true, status: true, shopStatus: true } } },
    });
    for (const r of rows) {
      // Đã xoá trên mọi store (người xem thấy): coi như chưa đăng.
      if (!r.targets.length || r.targets.every((t) => t.shopStatus === 'DELETED')) continue;
      const k = ideaKey(r.sourceStoreId!, r.sourceProductId!);
      const cur = map.get(k) ?? { listings: 0, stores: [], running: false, lastAt: r.createdAt };
      cur.listings++;
      for (const t of r.targets) {
        if (t.status === 'SUCCEEDED' && t.shopStatus !== 'DELETED' && !cur.stores.includes(t.storeName)) cur.stores.push(t.storeName);
        if (t.status === 'QUEUED' || t.status === 'RUNNING') cur.running = true;
      }
      if (r.createdAt > cur.lastAt) cur.lastAt = r.createdAt;
      map.set(k, cur);
    }
    return map;
  }

  /** Các lượt đăng từ sản phẩm này; link chỉ có khi người xem mở được lượt đăng đó. */
  async listingsOf(storeId: number, productId: string, actor: AuthUser) {
    const visible = await this.visibleTargets(actor);
    const rows = await this.prisma.listing.findMany({
      where: {
        sourcePlatform: platformOf(storeId),
        sourceStoreId: storeId,
        sourceProductId: productId,
        targets: { some: { AND: [visible, { OR: [{ shopStatus: null }, { shopStatus: { not: 'DELETED' } }] }] } },
      },
      include: { targets: { where: visible, select: { storeName: true, status: true, shopStatus: true }, orderBy: { createdAt: 'asc' } }, createdBy: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((l) => ({
      id: actor.role === 'ADMIN' || l.createdById === actor.id ? l.id : null,
      title: l.title,
      templateName: l.templateName,
      createdAt: l.createdAt,
      createdBy: l.createdBy?.name ?? null,
      targets: l.targets,
    }));
  }

  /**
   * Dữ liệu điền sẵn form đăng: tên đã làm sạch, mô tả TikTok, ảnh đã tải về Macor.
   * Gọi lại không tạo bản ghi ảnh mới (dùng lại theo nội dung).
   */
  async prepare(storeId: number, productId: string, actor: AuthUser) {
    const p = await this.ideas.detail(storeId, productId);
    const planned = planImages(p).slice(0, MAX_IMAGES);
    const skipped = Math.max(0, planImages(p).length - MAX_IMAGES);
    const base = cleanIdeaTitle(p.title)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50) || 'tiktok';
    const failures: string[] = [];
    const results = await mapLimit(planned, DOWNLOAD_CONCURRENCY, async (img, i): Promise<{ upload: UploadView; tiktokValue: string | null } | null> => {
      try {
        const name = `${base}-${i + 1}`;
        const urlKey = imageKey(img.url);
        const cached = await this.prisma.ideaImage.findUnique({ where: { urlKey } });
        if (cached) return { upload: uploadView(await this.uploads.createFromStored(cached, name, actor)), tiktokValue: img.tiktokValue };
        const buf = await this.fetcher.fetch(img.url);
        const u = await this.uploads.createFromBuffer(buf, name, actor, { reuseOwn: true });
        // Hai lượt chuẩn bị cùng lúc (hai tab, bấm lại) có thể cùng ghi một ảnh: đã có thì bỏ qua.
        await this.prisma.ideaImage.createMany({
          data: [{ urlKey, sha256: u.sha256, storageKey: u.storageKey, mimeType: u.mimeType, size: u.size, width: u.width, height: u.height }],
          skipDuplicates: true,
        });
        return { upload: uploadView(u), tiktokValue: img.tiktokValue };
      } catch (err) {
        const reason = err instanceof HttpException ? ([] as string[]).concat((err.getResponse() as { message?: string | string[] }).message ?? err.message).join(', ') : (err as Error).message;
        failures.push(`Ảnh ${i + 1}${img.tiktokValue ? ` (${img.tiktokValue})` : ''}: ${reason}`);
        return null;
      }
    });
    const images = results.filter((r): r is NonNullable<typeof r> => r !== null);
    const warnings = [...failures];
    if (skipped) warnings.push(`Sản phẩm có ${planned.length + skipped} ảnh, chỉ lấy ${MAX_IMAGES} ảnh đầu`);
    if (!images.length && planned.length) warnings.push('Không tải được ảnh nào từ sản phẩm gốc; làm mới sản phẩm rồi thử lại, hoặc tự tải ảnh lên');
    return {
      source: { platform: platformOf(storeId), storeId, productId },
      idea: {
        storeName: p.storeName,
        title: p.title,
        image: p.images[0] ?? null,
        currency: p.currency,
        priceMin: p.priceMin,
        priceMax: p.priceMax,
        sold30d: p.sales.sold30d,
        skuCount: p.variants.length,
        category: p.category?.name ?? null,
      },
      title: cleanIdeaTitle(p.title),
      descriptionHtml: p.descriptionHtml,
      images,
      published: await this.listingsOf(storeId, productId, actor),
      reviewSource: await this.reviewSource(storeId, productId, p.title),
      warnings,
    };
  }

  /** Template đang dùng được để đăng (bỏ template lưu trữ hoặc cấu hình đang lỗi). */
  async usableTemplates(): Promise<SuggestTemplate[]> {
    const rows = await this.prisma.template.findMany({ where: { status: 'ACTIVE' }, orderBy: { updatedAt: 'desc' } });
    const out: SuggestTemplate[] = [];
    for (const t of rows) {
      try {
        if (this.templates.analyzeTemplate(t).errors.length) continue;
        out.push({ id: t.id, name: t.name, code: t.code, kind: t.kind, config: this.templates.config(t) });
      } catch {
        // Cấu hình hỏng: không gợi ý template này.
      }
    }
    return out;
  }

  /** Tự nhận diện template cho sản phẩm TikTok (xem template-suggest.ts). */
  async suggest(storeId: number, productId: string, templates?: SuggestTemplate[]): Promise<TemplateSuggestion> {
    const p = await this.ideas.detail(storeId, productId);
    return suggestTemplate(templates ?? (await this.usableTemplates()), p);
  }

  /** Khớp option/giá trị TikTok với template: giá trị và tổ hợp nào cần tắt, ảnh nào gán cho màu nào. */
  async match(storeId: number, productId: string, body: unknown, actor: AuthUser) {
    const { templateId, priceSource, priceRule } = parseOrThrow(matchSchema, body);
    const t = await this.templates.get(templateId, actor);
    if (t.status !== 'ACTIVE') throw new BadRequestException(['Template đã lưu trữ, không dùng để đăng được']);
    const p = await this.ideas.detail(storeId, productId);
    const m = matchTemplate(this.templates.config(t), p);
    // Giá TikTok thành giá riêng của sản phẩm (sửa tiếp được ở bảng giá). Không có giá gạch TikTok thì 0 = không
    // dùng giá gạch của template (giá gạch template so với giá TikTok có thể sai).
    const priced =
      priceSource === 'TIKTOK'
        ? Object.entries(m.prices).map(([key, tp]) => {
            const r = priceWithRule(tp, priceRule);
            return { key, price: r.price, compareAtPrice: r.compareAtPrice ?? 0, disabled: false };
          })
        : [];
    const values = priced.map((v) => v.price);
    return {
      templateId,
      priceSource,
      priceRule,
      pricing: {
        source: priceSource,
        priced: priced.length,
        unpriced: priceSource === 'TIKTOK' ? m.unpriced : [],
        merged: Object.values(m.prices).filter((x) => x.mixed).length,
        min: values.length ? Math.min(...values) : null,
        max: values.length ? Math.max(...values) : null,
      },
      excluded: m.excluded,
      variants: [...m.disabledKeys.map((key) => ({ key, price: null, compareAtPrice: null, disabled: true })), ...priced],
      options: m.options,
      tiktokUnmatched: m.tiktokUnmatched,
      variantCount: m.variantCount,
      templateVariantCount: m.templateVariantCount,
      imageOptions: m.imageOptions,
      warnings: m.warnings,
    };
  }
}
