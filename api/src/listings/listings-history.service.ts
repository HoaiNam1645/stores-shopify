import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { StoreAccessService } from '../access/store-access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { parseOrThrow } from '../common/zod.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StoresService } from '../stores/stores.service.js';
import { templateConfigSchema } from '../templates/template-config.js';
import { slugify } from '../templates/template-engine.js';
import { toShopifyCsv } from '../templates/template-csv.js';
import { applyListing, renderListingContent } from './listing-engine.js';
import { listingInputSchema } from './listing-input.js';
import { adminProductUrl } from './listings.service.js';
import { ShopifyCatalog } from './shopify-catalog.js';

export const HISTORY_PAGE = 50;
/** Giới hạn mỗi lần xuất CSV (mỗi sản phẩm một lần gọi Shopify để lấy URL ảnh). */
export const MAX_EXPORT = 200;

const filterSchema = z.object({
  q: z.string().trim().max(200).default(''),
  createdById: z.string().uuid().optional(),
  storeId: z.string().uuid().optional(),
  templateId: z.string().uuid().optional(),
  batchId: z.string().uuid().optional(),
  state: z.enum(['', 'running', 'succeeded', 'failed']).default(''),
  /** Trạng thái trên Shopify. Mặc định ẩn sản phẩm đã xoá trên mọi store đã đăng. */
  shop: z.enum(['', 'active', 'draft', 'archived', 'deleted', 'all']).default(''),
  from: z.coerce.date().optional(),
  cursor: z.string().uuid().optional(),
});

const exportSchema = filterSchema.extend({
  /** Danh sách id cách nhau dấu phẩy; trống = mọi lượt khớp bộ lọc. */
  ids: z
    .string()
    .default('')
    .transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.string().uuid('Mã lượt đăng không hợp lệ')).max(MAX_EXPORT, `Mỗi lần xuất tối đa ${MAX_EXPORT} sản phẩm`)),
});

export type OverallState = 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'PARTIAL';

@Injectable()
export class ListingsHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccessService,
    private readonly stores: StoresService,
    private readonly catalog: ShopifyCatalog,
    private readonly audit: AuditService,
  ) {}

  private where(f: z.output<typeof filterSchema>, actor: AuthUser): Prisma.ListingWhereInput {
    const and: Prisma.ListingWhereInput[] = [];
    // User chỉ thấy lượt của mình, bỏ qua mọi bộ lọc người đăng.
    if (actor.role !== 'ADMIN') and.push({ createdById: actor.id });
    else if (f.createdById) and.push({ createdById: f.createdById });
    if (f.q) {
      and.push({
        OR: [
          { title: { contains: f.q, mode: 'insensitive' } },
          { handle: { contains: slugify(f.q) || f.q, mode: 'insensitive' } },
          { productCode: { equals: f.q } },
          { templateCode: { equals: f.q.toUpperCase() } },
        ],
      });
    }
    if (f.storeId) and.push({ targets: { some: { storeId: f.storeId } } });
    if (f.templateId) and.push({ templateId: f.templateId });
    if (f.batchId) and.push({ batchId: f.batchId });
    if (f.state === 'running') and.push({ targets: { some: { status: { in: ['QUEUED', 'RUNNING'] } } } });
    if (f.state === 'failed') and.push({ targets: { some: { status: 'FAILED' } } });
    if (f.state === 'succeeded') and.push({ targets: { every: { status: 'SUCCEEDED' } } });
    if (f.from) and.push({ createdAt: { gte: f.from } });
    // "Còn trên store" = có ít nhất một store chưa xoá (null = chưa đăng xong/chưa đồng bộ, vẫn tính là còn).
    const alive: Prisma.ListingWhereInput = {
      OR: [{ targets: { some: { OR: [{ shopStatus: null }, { shopStatus: { not: 'DELETED' } }] } } }, { targets: { none: {} } }],
    };
    if (f.shop === '') and.push(alive);
    if (f.shop === 'deleted') and.push({ NOT: alive });
    if (f.shop === 'active' || f.shop === 'draft' || f.shop === 'archived') and.push({ targets: { some: { shopStatus: f.shop.toUpperCase() } } });
    return { AND: and };
  }

  async list(query: unknown, actor: AuthUser) {
    const f = parseOrThrow(filterSchema, query);
    const rows = await this.prisma.listing.findMany({
      where: this.where(f, actor),
      include: { targets: { orderBy: { createdAt: 'asc' } }, createdBy: { select: { id: true, name: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: HISTORY_PAGE + 1,
      ...(f.cursor ? { cursor: { id: f.cursor }, skip: 1 } : {}),
    });
    const more = rows.length > HISTORY_PAGE;
    const page = rows.slice(0, HISTORY_PAGE);
    const thumbIds = page.map((l) => listingInputSchema.safeParse(l.input).data?.images[0]?.uploadId).filter((x): x is string => !!x);
    const ok = new Set((await this.prisma.upload.findMany({ where: { id: { in: thumbIds } }, select: { id: true } })).map((u) => u.id));
    return {
      listings: page.map((l) => {
        const thumb = listingInputSchema.safeParse(l.input).data?.images[0]?.uploadId;
        return {
          id: l.id,
          title: l.title,
          productCode: l.productCode,
          status: l.status,
          templateName: l.templateName,
          templateCode: l.templateCode,
          variantCount: l.variantCount,
          priceMin: l.priceMin,
          priceMax: l.priceMax,
          createdBy: l.createdBy,
          createdAt: l.createdAt,
          updatedAt: l.updatedAt,
          thumbnailUrl: thumb && ok.has(thumb) ? `/api/uploads/${thumb}` : null,
          state: overall(l.targets.map((t) => t.status)),
          targets: l.targets.map((t) => ({
            id: t.id,
            storeId: t.storeId,
            storeName: t.storeName,
            status: t.status,
            error: t.error,
            /** ACTIVE | DRAFT | ARCHIVED | DELETED; null = chưa đăng xong hoặc chưa đồng bộ. */
            shopStatus: t.shopStatus,
            shopTitle: t.shopTitle,
            shopSyncedAt: t.shopSyncedAt,
            adminUrl: t.shopStatus === 'DELETED' ? null : adminProductUrl(t.storeDomain, t.productId),
          })),
        };
      }),
      nextCursor: more ? page[page.length - 1]!.id : null,
    };
  }

  /** Bộ lọc: người đăng (chỉ Admin) và store người này được thấy. */
  async facets(actor: AuthUser) {
    const stores = await this.prisma.store.findMany({ where: this.access.storeFilter(actor), select: { id: true, name: true }, orderBy: { name: 'asc' } });
    const users = actor.role === 'ADMIN' ? await this.prisma.user.findMany({ where: { listings: { some: {} } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) : [];
    return { stores, users };
  }

  /**
   * CSV chuẩn Shopify cho các sản phẩm đã chọn (hoặc mọi sản phẩm khớp bộ lọc).
   * URL ảnh lấy từ CDN Shopify của store đăng thành công đầu tiên (ảnh trong hệ thống là riêng tư).
   */
  async exportCsv(query: unknown, actor: AuthUser): Promise<{ filename: string; csv: string; count: number }> {
    const f = parseOrThrow(exportSchema, query);
    const where: Prisma.ListingWhereInput = f.ids.length ? { AND: [this.where({ ...f, q: '', state: '', shop: 'all', from: undefined, cursor: undefined }, actor), { id: { in: f.ids } }] } : this.where(f, actor);
    const rows = await this.prisma.listing.findMany({ where, include: { targets: true }, orderBy: { createdAt: 'desc' }, take: MAX_EXPORT + 1 });
    if (!rows.length) throw new BadRequestException(['Không có sản phẩm nào để xuất']);
    if (rows.length > MAX_EXPORT) throw new BadRequestException([`Có hơn ${MAX_EXPORT} sản phẩm khớp bộ lọc; thu hẹp bộ lọc hoặc chọn từng sản phẩm`]);

    const parts: string[] = [];
    for (const [i, l] of rows.entries()) {
      const config = templateConfigSchema.parse(l.config);
      const input = listingInputSchema.parse(l.input);
      const applied = applyListing(config, input, { templateCode: l.templateCode, productCode: l.productCode });
      const done = l.targets.find((t) => t.status === 'SUCCEEDED' && t.productId && t.storeId && t.shopStatus !== 'DELETED');
      const content = renderListingContent(applied.config, applied.analysis, { title: l.title, templateName: l.templateName, templateCode: l.templateCode, storeName: done?.storeName, descriptionHtml: input.descriptionHtml });
      // Handle thực tế trên store (có thể có hậu tố -2 khi trùng).
      if (done?.productHandle) content.handle = done.productHandle;
      let media: Awaited<ReturnType<ShopifyCatalog['productImages']>> = null;
      if (done) {
        try {
          const { domain, token } = await this.stores.getAccessToken(done.storeId!);
          media = await this.catalog.productImages(domain, token, done.productId!);
        } catch {
          media = null; // Không lấy được ảnh thì vẫn xuất phần còn lại.
        }
      }
      const analysis = { ...applied.analysis, variants: applied.active };
      parts.push(toShopifyCsv(applied.config, analysis, content, l.title, { status: l.status, images: media?.images, variantImages: media?.variantImages, header: i === 0 }));
    }
    await this.audit.record({ actorId: actor.id, action: 'listing.export', targetType: 'listing', meta: { count: rows.length } });
    const stamp = new Date().toISOString().slice(0, 10);
    return { filename: rows.length === 1 ? `san-pham-${slugify(rows[0]!.title).slice(0, 60) || rows[0]!.productCode}.csv` : `san-pham-${stamp}-${rows.length}.csv`, csv: parts.join(''), count: rows.length };
  }
}

export function overall(statuses: string[]): OverallState {
  if (statuses.some((s) => s === 'QUEUED' || s === 'RUNNING')) return 'RUNNING';
  if (statuses.every((s) => s === 'SUCCEEDED')) return 'SUCCEEDED';
  if (statuses.every((s) => s === 'FAILED')) return 'FAILED';
  return 'PARTIAL';
}
