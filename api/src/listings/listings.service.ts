import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type Listing, type ListingTarget, type Store, type Template } from '@prisma/client';
import { z } from 'zod';
import { StoreAccessService } from '../access/store-access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { cleanDescription } from '../common/html.js';
import { parseOrThrow } from '../common/zod.js';
import { KeywordsService } from '../keywords/keywords.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StoresService } from '../stores/stores.service.js';
import { templateConfigSchema, type TemplateConfig } from '../templates/template-config.js';
import { TemplatesService } from '../templates/templates.service.js';
import { uploadView, UploadsService } from '../uploads/uploads.service.js';
import {
  applyListing,
  keywordFields,
  localChecks,
  productCodeFor,
  renderListingContent,
  summarize,
  usedOptions,
  type Check,
  type StoreForCheck,
} from './listing-engine.js';
import { listingInputSchema, type ListingInput } from './listing-input.js';
import { initialSteps } from './listing-steps.js';
import { ShopifyCatalog } from './shopify-catalog.js';

/** Xem trước cho phép form chưa đủ (chưa có tên, chưa chọn store). */
const previewSchema = listingInputSchema.extend({
  title: z.string().trim().max(255).default(''),
  /** Đang sửa lượt đăng này: dùng bản chụp template và mã sản phẩm của nó. */
  listingId: z.string().uuid().nullable().default(null),
});

const storeChecksSchema = z.object({
  templateId: z.string().uuid(),
  listingId: z.string().uuid().nullable().default(null),
  storeIds: z.array(z.string().uuid()).max(50),
  handle: z.string().max(255).default(''),
  collections: listingInputSchema.shape.collections,
});

const retrySchema = z.object({}).passthrough();

type ListingWithTargets = Listing & { targets: ListingTarget[] };

interface Source {
  config: TemplateConfig;
  template: Pick<Template, 'id' | 'name' | 'code' | 'kind' | 'version'>;
  productCode: string;
  listing: ListingWithTargets | null;
}

@Injectable()
export class ListingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly templates: TemplatesService,
    private readonly access: StoreAccessService,
    private readonly keywords: KeywordsService,
    private readonly uploads: UploadsService,
    private readonly stores: StoresService,
    private readonly catalog: ShopifyCatalog,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------- nguồn dữ liệu

  /** Lượt đăng mà người này được xem/sửa: Admin mọi lượt, User lượt của mình. */
  async getOwned(id: string, actor: AuthUser): Promise<ListingWithTargets> {
    const l = await this.prisma.listing.findUnique({ where: { id }, include: { targets: { orderBy: { createdAt: 'asc' } } } });
    if (!l || (actor.role !== 'ADMIN' && l.createdById !== actor.id)) throw new NotFoundException('Không tìm thấy lượt đăng');
    return l;
  }

  private async source(templateId: string, listingId: string | null, actor: AuthUser): Promise<Source> {
    if (listingId) {
      const listing = await this.getOwned(listingId, actor);
      if (listing.templateId !== templateId) throw new BadRequestException(['Không đổi được template của sản phẩm đã đăng']);
      return {
        config: templateConfigSchema.parse(listing.config),
        template: { id: templateId, name: listing.templateName, code: listing.templateCode, kind: '', version: listing.templateVersion },
        productCode: listing.productCode,
        listing,
      };
    }
    const t = await this.templates.get(templateId, actor);
    if (t.status !== 'ACTIVE') throw new BadRequestException(['Template đã lưu trữ, không dùng để đăng được']);
    return { config: this.templates.config(t), template: t, productCode: productCodeFor(t.productSeq + 1), listing: null };
  }

  /** Store được chọn, kèm kiểm tra quyền. Store không được phép coi như không tồn tại. */
  private async selectedStores(ids: string[], actor: AuthUser): Promise<Store[]> {
    const unique = [...new Set(ids)];
    const rows = await this.prisma.store.findMany({ where: { id: { in: unique }, ...this.access.storeFilter(actor) } });
    if (rows.length !== unique.length) throw new BadRequestException(['Có store không tồn tại hoặc bạn chưa được cấp quyền']);
    return unique.map((id) => rows.find((r) => r.id === id)!);
  }

  private async otherKinds(): Promise<string[]> {
    return this.templates.kinds();
  }

  /** Tính toàn bộ: biến thể, nội dung, kiểm tra. Dùng chung cho xem trước và khi đăng thật. */
  private async evaluate(src: Source, input: Pick<ListingInput, 'title' | 'excluded' | 'variants' | 'images' | 'descriptionHtml' | 'source' | 'reviews' | 'inventory' | 'collections'>, stores: Store[]) {
    const applied = applyListing(src.config, input, { templateCode: src.template.code, productCode: src.productCode });
    const title = input.title.trim();
    const content = renderListingContent(applied.config, applied.analysis, {
      title: title || 'Tên sản phẩm',
      templateName: src.template.name,
      templateCode: src.template.code,
      storeName: stores[0]?.name ?? 'Tên store',
      descriptionHtml: input.descriptionHtml,
    });
    const hits = title ? await this.keywords.check(keywordFields(title, content, applied.config, applied.active)) : [];
    const kind = src.listing ? (await this.prisma.template.findUnique({ where: { id: src.template.id }, select: { kind: true } }))?.kind ?? '' : src.template.kind;
    const storeChecks: StoreForCheck[] = stores.map((s) => ({ id: s.id, name: s.name, status: s.status, currency: s.currency, missingScopes: s.missingScopes, grantedScopes: s.grantedScopes }));
    const checks = localChecks({ title, templateKind: kind, otherKinds: await this.otherKinds(), applied, images: input.images, keywordHits: hits, stores: storeChecks, extraPublishScopes: input.reviews?.enabled || input.source?.platform === 'LIST_IDEAS' ? ['write_metaobjects'] : [] });
    checks.push(...(await this.duplicateChecks(input.source, stores, src.listing?.id ?? null)));
    return { applied, content, hits, checks };
  }

  /** Cùng sản phẩm Ideas đã đăng lên store này: cảnh báo (không chặn, có thể cố ý đăng theo template khác). */
  private async duplicateChecks(source: ListingInput['source'], stores: Store[], exceptId: string | null): Promise<Check[]> {
    if (!source || !stores.length) return [];
    const rows = await this.prisma.listingTarget.findMany({
      where: {
        storeId: { in: stores.map((s) => s.id) },
        // Đã xoá trên store thì đăng lại không bị coi là trùng.
        OR: [{ shopStatus: null }, { shopStatus: { not: 'DELETED' } }],
        listing: { sourcePlatform: source.platform, sourceStoreId: source.storeId, sourceProductId: source.productId, ...(exceptId ? { id: { not: exceptId } } : {}) },
      },
      include: { listing: { select: { title: true, createdAt: true } } },
      orderBy: { createdAt: 'desc' },
    });
    const seen = new Set<string>();
    const checks: Check[] = [];
    for (const r of rows) {
      if (!r.storeId || seen.has(r.storeId)) continue;
      seen.add(r.storeId);
      const when = r.listing.createdAt.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
      checks.push({ id: `dup-${r.storeId}`, level: 'warning', message: `${r.storeName}: sản phẩm TikTok này đã đăng ngày ${when} (“${r.listing.title}”)`, area: 'stores' });
    }
    return checks;
  }

  // ---------------------------------------------------------------- xem trước

  async preview(body: unknown, actor: AuthUser) {
    const input = parseOrThrow(previewSchema, body);
    const src = await this.source(input.templateId, input.listingId, actor);
    const stores = await this.selectedStores(input.storeIds, actor);
    if (input.images.length) await this.uploads.assertUsable(input.images.map((i) => i.uploadId), actor);
    const { applied, content, hits, checks } = await this.evaluate(src, input, stores);

    // Giá theo template (chưa áp sửa riêng của sản phẩm) để hiện cột "Giá template".
    const base = applyListing(src.config, { excluded: {}, variants: [], inventory: input.inventory }, { templateCode: src.template.code, productCode: src.productCode });
    const final = new Map(applied.analysis.variants.map((v) => [v.key, v]));
    const excludedKeys = new Set(Object.entries(input.excluded).flatMap(([k, vals]) => vals.map((v) => `${k}\u0000${v}`)));
    const optionIndex = src.config.options.map((o) => o.key);
    const own = new Map(input.variants.map((v) => [v.key, v]));

    return {
      template: { id: src.template.id, name: src.template.name, code: src.template.code, version: src.template.version },
      productCode: src.productCode,
      defaultStatus: src.config.defaults.status,
      options: src.config.options.map((o) => ({
        key: o.key,
        name: o.name,
        values: o.values.map((v) => ({ value: v.value, swatch: v.swatch, excluded: excludedKeys.has(`${o.key}\u0000${v.value}`) })),
      })),
      variants: base.analysis.variants.map((b) => {
        const f = final.get(b.key)!;
        const excluded = b.values.some((val, i) => excludedKeys.has(`${optionIndex[i]}\u0000${val}`));
        const o = own.get(b.key);
        return {
          key: b.key,
          values: b.values,
          groupName: b.groupName,
          templatePrice: b.price,
          templateCompareAtPrice: b.compareAtPrice,
          price: f.price,
          compareAtPrice: f.compareAtPrice,
          sku: f.sku,
          weightGrams: f.weightGrams,
          /** Tắt sẵn trong template: không bật lại được ở đây. */
          templateDisabled: b.disabled,
          excluded,
          disabled: f.disabled,
          ownPrice: o?.price ?? null,
          ownCompareAtPrice: o?.compareAtPrice ?? null,
          /** Số lượng khi không nhập riêng ô này; null = không theo dõi kho. */
          templateQuantity: b.quantity,
          quantity: f.quantity,
        };
      }),
      summary: {
        variantCount: applied.active.length,
        priceMin: applied.analysis.priceMin,
        priceMax: applied.analysis.priceMax,
        options: usedOptions(applied.config, applied.active),
      },
      /** Đang áp dụng (đã tính phần chọn riêng của sản phẩm) và theo template. */
      inventory: {
        track: applied.config.defaults.trackInventory,
        oversell: applied.config.defaults.oversell,
        total: applied.active.reduce((n, v) => n + (v.quantity ?? 0), 0),
        template: { track: src.config.defaults.trackInventory, oversell: src.config.defaults.oversell, quantity: src.config.defaults.stockQuantity },
      },
      collections: { current: applied.config.defaults.collections, template: src.config.defaults.collections },
      content,
      // Phần khách thấy trên trang sản phẩm: mô tả đã lọc thẻ để web hiện thẳng, form cá nhân hoá.
      storefront: {
        vendor: src.config.defaults.vendor,
        productType: src.config.defaults.productType,
        descriptionHtml: cleanDescription(content.descriptionHtml),
        personalization: src.config.personalization.enabled ? { title: src.config.personalization.title, fields: src.config.personalization.fields } : null,
      },
      keywordHits: hits,
      checks,
      ...summarize(checks),
    };
  }

  /** Kiểm tra cần gọi Shopify: collection, theme template, handle. Chỉ cảnh báo, không chặn đăng. */
  async storeChecks(body: unknown, actor: AuthUser): Promise<{ checks: Check[] }> {
    const input = parseOrThrow(storeChecksSchema, body);
    const src = await this.source(input.templateId, input.listingId, actor);
    const stores = await this.selectedStores(input.storeIds, actor);
    const d = { ...src.config.defaults, collections: input.collections ?? src.config.defaults.collections };
    const checks: Check[] = [];
    await Promise.all(
      stores.map(async (s) => {
        if (s.status !== 'CONNECTED') return;
        try {
          const { domain, token } = await this.stores.getAccessToken(s.id);
          if (d.collections.length) {
            const r = await this.catalog.collectionsByHandle(domain, token, d.collections);
            if (r.missing.length) checks.push({ id: `remote-coll-${s.id}`, level: 'warning', message: `${s.name}: chưa có collection ${r.missing.join(', ')} (bỏ qua khi đăng)`, area: 'stores' });
            else checks.push({ id: `remote-coll-${s.id}`, level: 'ok', message: `${s.name}: có đủ ${r.found.length} collection`, area: 'stores' });
            const smart = r.found.filter((c) => c.smart);
            if (smart.length) checks.push({ id: `remote-smart-${s.id}`, level: 'ok', message: `${s.name}: ${smart.map((c) => c.title).join(', ')} là collection tự động; sản phẩm không khớp điều kiện sẽ được thêm tay khi đăng`, area: 'stores' });
          }
          if (d.themeTemplate) {
            const ok = await this.catalog.themeTemplateExists(domain, token, d.themeTemplate);
            if (ok === false) checks.push({ id: `remote-theme-${s.id}`, level: 'warning', message: `${s.name}: theme đang dùng không có template product.${d.themeTemplate} (sẽ dùng template mặc định)`, area: 'stores' });
            else if (ok) checks.push({ id: `remote-theme-${s.id}`, level: 'ok', message: `${s.name}: có theme template product.${d.themeTemplate}`, area: 'stores' });
          }
          const target = src.listing?.targets.find((t) => t.storeId === s.id);
          if (input.handle && !target?.productId) {
            const p = await this.catalog.productByHandle(domain, token, input.handle);
            if (p && p.listingId !== src.listing?.id) {
              checks.push({ id: `remote-handle-${s.id}`, level: 'warning', message: `${s.name}: handle “${input.handle}” đã có sản phẩm khác, sẽ thêm hậu tố (-2, -3…)`, area: 'stores' });
            }
          }
        } catch (err) {
          checks.push({ id: `remote-${s.id}`, level: 'warning', message: `${s.name}: không kiểm tra được trên Shopify (${(err as Error).message})`, area: 'stores' });
        }
      }),
    );
    return { checks };
  }

  // ---------------------------------------------------------------- đăng và sửa

  /** Kiểm tra quyền store (dùng cho lô đăng). Store không được phép coi như không tồn tại. */
  assertStores(ids: string[], actor: AuthUser): Promise<Store[]> {
    return this.selectedStores(ids, actor);
  }

  /**
   * Kiểm tra trước khi đăng mà không cần ảnh thật (xem lại lô đăng: ảnh chưa tải về).
   * Ảnh chỉ cần số lượng và giá trị gán; uploadId không được dùng.
   */
  async dryRun(input: ListingInput, actor: AuthUser) {
    const src = await this.source(input.templateId, null, actor);
    const stores = await this.selectedStores(input.storeIds, actor);
    const { applied, checks, hits } = await this.evaluate(src, input, stores);
    return {
      checks,
      keywordHits: hits,
      summary: { variantCount: applied.active.length, priceMin: applied.analysis.priceMin, priceMax: applied.analysis.priceMax },
    };
  }

  async create(body: unknown, actor: AuthUser, opts: { batchId?: string } = {}): Promise<ListingWithTargets> {
    const input: ListingInput = { ...parseOrThrow(listingInputSchema, body), restock: false };
    const src = await this.source(input.templateId, null, actor);
    if (input.source) {
      const found =
        input.source.platform === 'LIST_IDEAS'
          ? await this.prisma.listIdeaProduct.findUnique({ where: { listingId: input.source.productId }, select: { listingId: true } })
          : await this.prisma.ideaProduct.findUnique({ where: { storeId_productId: { storeId: input.source.storeId, productId: input.source.productId } }, select: { productId: true } });
      if (!found) throw new BadRequestException([input.source.platform === 'LIST_IDEAS' ? 'Không tìm thấy sản phẩm gốc ở List Ideas' : 'Không tìm thấy sản phẩm gốc ở Ideas (thử đồng bộ lại)']);
    }
    const stores = await this.selectedStores(input.storeIds, actor);
    await this.uploads.assertUsable(input.images.map((i) => i.uploadId), actor);
    const { applied, content, checks } = await this.evaluate(src, input, stores);
    this.assertNoErrors(checks);

    const listing = await this.prisma.$transaction(async (tx) => {
      // Cấp số thứ tự sản phẩm nguyên tử: hai người đăng cùng lúc không trùng mã {{product}}.
      const t = await tx.template.update({ where: { id: src.template.id }, data: { productSeq: { increment: 1 } } });
      const productCode = productCodeFor(t.productSeq);
      return tx.listing.create({
        data: {
          title: input.title,
          productCode,
          handle: content.handle,
          status: input.status,
          templateId: t.id,
          templateCode: t.code,
          templateName: t.name,
          templateVersion: t.version,
          config: src.config as Prisma.InputJsonValue,
          input: input as unknown as Prisma.InputJsonValue,
          variantCount: applied.active.length,
          priceMin: applied.analysis.priceMin,
          priceMax: applied.analysis.priceMax,
          sourcePlatform: input.source?.platform ?? null,
          sourceStoreId: input.source?.storeId ?? null,
          sourceProductId: input.source?.productId ?? null,
          batchId: opts.batchId ?? null,
          createdById: actor.id,
          updatedById: actor.id,
          targets: {
            create: stores.map((s) => ({
              storeId: s.id,
              storeName: s.name,
              storeDomain: s.domain,
              steps: initialSteps({ variantCount: applied.active.length, imageCount: input.images.length, update: false }) as unknown as Prisma.InputJsonValue,
            })),
          },
        },
        include: { targets: { orderBy: { createdAt: 'asc' } } },
      });
    });
    await this.audit.record({
      actorId: actor.id,
      action: 'listing.create',
      targetType: 'listing',
      targetId: listing.id,
      meta: { title: listing.title, template: listing.templateCode, stores: stores.map((s) => s.domain), status: listing.status },
    });
    return listing;
  }

  /**
   * Sửa sản phẩm đã đăng: lưu lựa chọn mới rồi đăng lại mọi store (cập nhật theo listing_id, không tạo trùng).
   * Thêm được store mới; bỏ store thì không xoá sản phẩm ở store đó (chỉ không cập nhật nữa).
   */
  async update(id: string, body: unknown, actor: AuthUser): Promise<ListingWithTargets> {
    const parsed = parseOrThrow(listingInputSchema, body);
    const src = await this.source(parsed.templateId, id, actor);
    const listing = src.listing!;
    // Nguồn Ideas cố định từ lúc tạo, không đổi qua sửa.
    const input: ListingInput = { ...parsed, source: sourceOf(listing), restock: false };
    if (listing.targets.some((t) => t.status === 'RUNNING' || t.status === 'QUEUED')) {
      throw new ConflictException('Sản phẩm đang được đăng, chờ xong rồi sửa');
    }
    // Đã xoá trên Shopify: sửa sẽ tạo lại sản phẩm, không phải ý người dùng. Đăng mới nếu muốn có lại.
    const gone = listing.targets.filter((t) => t.shopStatus === 'DELETED' && t.storeId && input.storeIds.includes(t.storeId));
    if (gone.length) {
      throw new BadRequestException([`Sản phẩm đã bị xoá trên ${gone.map((t) => t.storeName).join(', ')}. Bỏ store đó khỏi lượt sửa, hoặc đăng mới nếu muốn đưa lại lên store.`]);
    }
    const existing = listing.targets.filter((t) => t.storeId).map((t) => t.storeId!);
    const stores = await this.selectedStores([...new Set([...existing.filter((sid) => input.storeIds.includes(sid)), ...input.storeIds])], actor);
    await this.uploads.assertUsable(input.images.map((i) => i.uploadId), actor);
    const { applied, checks } = await this.evaluate(src, input, stores);
    this.assertNoErrors(checks);

    const steps = (update: boolean) => initialSteps({ variantCount: applied.active.length, imageCount: input.images.length, update }) as unknown as Prisma.InputJsonValue;
    await this.prisma.$transaction(async (tx) => {
      // Lấy lại trạng thái trong transaction: chặn hai người cùng bấm cập nhật.
      const busy = await tx.listingTarget.count({ where: { listingId: id, status: { in: ['QUEUED', 'RUNNING'] } } });
      if (busy) throw new ConflictException('Sản phẩm đang được đăng, chờ xong rồi sửa');
      await tx.listing.update({
        where: { id },
        data: {
          title: input.title,
          status: input.status,
          input: input as unknown as Prisma.InputJsonValue,
          variantCount: applied.active.length,
          priceMin: applied.analysis.priceMin,
          priceMax: applied.analysis.priceMax,
          updatedById: actor.id,
        },
      });
      for (const s of stores) {
        const t = listing.targets.find((x) => x.storeId === s.id);
        if (t) {
          await tx.listingTarget.update({
            where: { id: t.id },
            data: { status: 'QUEUED', steps: steps(!!t.productId), error: null, queuedAt: new Date(), startedAt: null, finishedAt: null, storeName: s.name, ...(parsed.restock ? { stock: {} } : {}) },
          });
        } else {
          await tx.listingTarget.create({ data: { listingId: id, storeId: s.id, storeName: s.name, storeDomain: s.domain, steps: steps(false) } });
        }
      }
    });
    await this.audit.record({ actorId: actor.id, action: 'listing.update', targetType: 'listing', targetId: id, meta: { stores: stores.map((s) => s.domain), ...(parsed.restock ? { restock: true } : {}) } });
    return this.getOwned(id, actor);
  }

  /** Thử lại một store lỗi: chạy lại mọi bước; sản phẩm đã tạo được cập nhật, không tạo trùng. */
  async retry(id: string, targetId: string, body: unknown, actor: AuthUser): Promise<ListingWithTargets> {
    parseOrThrow(retrySchema, body ?? {});
    const listing = await this.getOwned(id, actor);
    const t = listing.targets.find((x) => x.id === targetId);
    if (!t) throw new NotFoundException('Không tìm thấy store của lượt đăng');
    if (!t.storeId) throw new BadRequestException(['Store này đã bị xoá khỏi hệ thống']);
    await this.selectedStores([t.storeId], actor);
    const res = await this.prisma.listingTarget.updateMany({
      where: { id: targetId, status: 'FAILED' },
      data: { status: 'QUEUED', error: null, queuedAt: new Date(), startedAt: null, finishedAt: null, steps: resetSteps(t.steps) },
    });
    if (!res.count) throw new ConflictException('Chỉ thử lại được store đang lỗi');
    await this.audit.record({ actorId: actor.id, action: 'listing.retry', targetType: 'listing', targetId: id, meta: { store: t.storeDomain } });
    return this.getOwned(id, actor);
  }

  private assertNoErrors(checks: Check[]) {
    const errors = checks.filter((c) => c.level === 'error').map((c) => c.message);
    if (errors.length) throw new BadRequestException(['Chưa đăng được, sửa các lỗi sau:', ...errors]);
  }

  // ---------------------------------------------------------------- hiển thị

  async view(id: string, actor: AuthUser) {
    const l = await this.getOwned(id, actor);
    const input = listingInputSchema.parse(l.input);
    const uploads = await this.prisma.upload.findMany({ where: { id: { in: input.images.map((i) => i.uploadId) } } });
    const createdBy = l.createdById ? await this.prisma.user.findUnique({ where: { id: l.createdById }, select: { id: true, name: true } }) : null;
    const template = l.templateId ? await this.prisma.template.findUnique({ where: { id: l.templateId }, select: { version: true, status: true } }) : null;
    return {
      listing: {
        id: l.id,
        title: l.title,
        productCode: l.productCode,
        handle: l.handle,
        status: l.status,
        templateId: l.templateId,
        templateName: l.templateName,
        templateCode: l.templateCode,
        templateVersion: l.templateVersion,
        templateLatestVersion: template?.version ?? null,
        templateArchived: template?.status === 'ARCHIVED',
        variantCount: l.variantCount,
        priceMin: l.priceMin,
        priceMax: l.priceMax,
        createdBy,
        createdAt: l.createdAt,
        updatedAt: l.updatedAt,
        input,
        source: sourceOf(l),
        images: input.images.map((i) => ({ ...i, upload: uploads.find((u) => u.id === i.uploadId) ? uploadView(uploads.find((u) => u.id === i.uploadId)!) : null })),
        targets: l.targets.map(targetView),
      },
    };
  }
}

export function sourceOf(l: Pick<Listing, 'sourcePlatform' | 'sourceStoreId' | 'sourceProductId'>): ListingInput['source'] {
  if (!l.sourceProductId || l.sourceStoreId === null) return null;
  if (l.sourcePlatform === 'TIKTOK' && l.sourceStoreId > 0) return { platform: 'TIKTOK', storeId: l.sourceStoreId, productId: l.sourceProductId };
  if (l.sourcePlatform === 'LIST_IDEAS' && l.sourceStoreId === 0) return { platform: 'LIST_IDEAS', storeId: 0, productId: l.sourceProductId };
  return null;
}

export function resetSteps(steps: unknown): Prisma.InputJsonValue {
  return ((steps as { state: string; note: string | null; at: string | null }[]) ?? []).map((s) => ({ ...s, state: 'pending', note: null, at: null })) as unknown as Prisma.InputJsonValue;
}

/** Link quản trị Shopify: admin.shopify.com/store/<tên store>/products/<số>. */
export function adminProductUrl(domain: string, productId: string | null): string | null {
  if (!productId) return null;
  const num = productId.split('/').pop();
  return `https://admin.shopify.com/store/${domain.replace(/\.myshopify\.com$/, '')}/products/${num}`;
}

export function targetView(t: ListingTarget) {
  return {
    id: t.id,
    storeId: t.storeId,
    storeName: t.storeName,
    storeDomain: t.storeDomain,
    status: t.status,
    steps: t.steps,
    productId: t.productId,
    productHandle: t.productHandle,
    adminUrl: t.shopStatus === 'DELETED' ? null : adminProductUrl(t.storeDomain, t.productId),
    // Chỉ sản phẩm Active mới mở được ngoài store.
    storefrontUrl: t.productHandle && t.shopStatus !== 'DELETED' ? `https://${t.storeDomain}/products/${t.productHandle}` : null,
    shopStatus: t.shopStatus,
    shopTitle: t.shopTitle,
    shopSyncedAt: t.shopSyncedAt,
    error: t.error,
    attempts: t.attempts,
    queuedAt: t.queuedAt,
    startedAt: t.startedAt,
    finishedAt: t.finishedAt,
  };
}
