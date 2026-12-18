import { BadGatewayException, BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { Store } from '@prisma/client';
import { z } from 'zod';
import { StoreAccessService } from '../access/store-access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { parseOrThrow } from '../common/zod.js';
import { ShopifyCatalog, ShopifyUserError } from '../listings/shopify-catalog.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ShopifyAuthError, ShopifyRequestError } from '../stores/shopify.client.js';
import { StoresService } from '../stores/stores.service.js';
import { UploadsService } from '../uploads/uploads.service.js';
import { diffRules, rulesSchema, toConditionInput, type Rules } from './collection-rules.js';
import { addToCollection, removeFromCollection, settle, SOURCE_TITLE } from './collection-products.js';
import { ShopifyCollections, type CollectionDetail, type CollectionWrite, type SourceView } from './shopify-collections.js';

const SORT_ORDERS = ['BEST_SELLING', 'MOST_RELEVANT', 'ALPHA_ASC', 'ALPHA_DESC', 'PRICE_ASC', 'PRICE_DESC', 'CREATED', 'CREATED_DESC', 'MANUAL'] as const;
const productIds = z.array(z.string().regex(/^gid:\/\/shopify\/Product\/\d+$/, 'Mã sản phẩm không hợp lệ')).max(250, 'Tối đa 250 sản phẩm mỗi lần');

const fields = {
  title: z.string().trim().min(1, 'Nhập tên collection').max(255),
  handle: z
    .string()
    .trim()
    .max(255)
    .regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/, 'Handle chỉ gồm chữ thường, số và dấu -'),
  descriptionHtml: z.string().max(100_000, 'Mô tả quá dài'),
  seoTitle: z.string().trim().max(255),
  seoDescription: z.string().trim().max(1000),
  sortOrder: z.enum(SORT_ORDERS, { message: 'Thứ tự sắp xếp không hợp lệ' }),
  /** Ảnh mới đã tải lên hệ thống. null = bỏ ảnh. */
  imageUploadId: z.string().uuid().nullable(),
  published: z.boolean(),
  rules: rulesSchema,
};

const createSchema = z.object({
  title: fields.title,
  handle: fields.handle.optional(),
  descriptionHtml: fields.descriptionHtml.optional(),
  seoTitle: fields.seoTitle.optional(),
  seoDescription: fields.seoDescription.optional(),
  sortOrder: fields.sortOrder.optional(),
  imageUploadId: fields.imageUploadId.optional(),
  published: fields.published.default(true),
  rules: fields.rules.nullable().default(null),
  productIds: productIds.default([]),
});

/** Chỉ gửi trường đã đổi: trường không có trong body được giữ nguyên trên Shopify. */
const updateSchema = z.object(fields).partial();
const productsSchema = z.object({ productIds: productIds.min(1, 'Chọn ít nhất một sản phẩm') });

const gid = (id: string) => `gid://shopify/Collection/${id}`;

/**
 * Nguồn dùng để sửa điều kiện: nguồn riêng của collection đang có điều kiện, không có thì nguồn riêng đầu tiên.
 * Nhiều hơn một nguồn có điều kiện (tạo trên Shopify) thì không sửa ở đây để khỏi đổi nghĩa.
 */
export function ruleSource(sources: SourceView[]): { source: SourceView | null; locked: boolean } {
  const withRules = sources.filter((s) => s.rules.length + s.otherConditions.length > 0);
  if (withRules.length > 1 || withRules.some((s) => !s.editable)) return { source: withRules[0]!, locked: true };
  return { source: withRules[0] ?? sources.find((s) => s.editable) ?? null, locked: false };
}

@Injectable()
export class CollectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccessService,
    private readonly stores: StoresService,
    private readonly shop: ShopifyCollections,
    private readonly catalog: ShopifyCatalog,
    private readonly uploads: UploadsService,
    private readonly audit: AuditService,
  ) {}

  async list(storeId: string, query: { q?: string; after?: string }, actor: AuthUser) {
    return this.on(storeId, actor, async ({ domain, token }) => {
      const r = await this.shop.list(domain, token, { q: String(query.q ?? '').slice(0, 100), after: query.after || null, first: 50 });
      return { collections: r.items, next: r.next };
    });
  }

  async get(storeId: string, id: string, actor: AuthUser) {
    return this.on(storeId, actor, async (s) => ({ collection: await this.view(s, gid(id)) }));
  }

  async products(storeId: string, id: string, after: string | undefined, actor: AuthUser) {
    return this.on(storeId, actor, async ({ domain, token }) => {
      const r = await this.shop.products(domain, token, gid(id), after || null);
      return { products: r.items, next: r.next };
    });
  }

  async searchProducts(storeId: string, q: string | undefined, actor: AuthUser) {
    return this.on(storeId, actor, async ({ domain, token }) => ({ products: await this.shop.searchProducts(domain, token, String(q ?? '').slice(0, 100)) }));
  }

  async create(storeId: string, body: unknown, actor: AuthUser) {
    const dto = parseOrThrow(createSchema, body);
    return this.on(storeId, actor, async (s) => {
      const conditions = dto.rules?.conditions ?? [];
      const input: CollectionWrite = { ...(await this.writeFields(s, dto, actor)), title: dto.title };
      if (conditions.length || dto.productIds.length) {
        input.sources = [
          {
            source: {
              title: SOURCE_TITLE,
              inclusion: {
                ...(conditions.length ? { matchType: dto.rules!.match, conditions: conditions.map((r) => toConditionInput(r, s.currency)) } : {}),
                ...(dto.productIds.length ? { selections: dto.productIds.map((productId) => ({ productId })) } : {}),
              },
            },
          },
        ];
      }
      let id: string;
      try {
        id = await this.shop.create(s.domain, s.token, input);
      } catch (err) {
        if (err instanceof ShopifyRequestError && err.uncertain) {
          throw new BadGatewayException(`${err.message}. Không rõ Shopify đã tạo collection chưa: mở danh sách Collections kiểm tra trước khi bấm tạo lại.`);
        }
        throw err;
      }
      // Đã tạo xong trên store: mọi lỗi từ đây chỉ là cảnh báo. Báo thất bại thì người dùng bấm lại, ra collection thứ hai.
      await this.record('collection.create', s, id, dto.title, actor);
      const warnings: string[] = [];
      if (dto.published) {
        const w = await this.publishQuietly(s, id);
        if (w) warnings.push(w);
      }
      const collection = await this.view(s, id).catch(() => null);
      if (!collection) warnings.push('Đã tạo collection nhưng chưa đọc lại được từ Shopify. Tải lại trang sau ít giây.');
      return { id, collection, warning: warnings.join('. ') || null };
    });
  }

  async update(storeId: string, id: string, body: unknown, actor: AuthUser) {
    const dto = parseOrThrow(updateSchema, body);
    return this.on(storeId, actor, async (s) => {
      const cur = await this.detail(s, gid(id));
      const input = await this.writeFields(s, dto, actor, cur);
      if (dto.handle && dto.handle !== cur.handle) input.redirectNewHandle = true;
      if (dto.rules) Object.assign(input, this.ruleChanges(cur, dto.rules, s.currency));
      if (Object.keys(input).length) await this.shop.update(s.domain, s.token, cur.id, input);
      let warning: string | null = null;
      if (dto.published !== undefined && dto.published !== cur.published) {
        if (!(await this.shop.setPublished(s.domain, s.token, cur.id, dto.published))) warning = 'Store không có kênh Online Store';
      }
      await this.record('collection.update', s, cur.id, dto.title ?? cur.title, actor, { fields: Object.keys(dto) });
      return { collection: await this.view(s, cur.id), warning };
    });
  }

  async remove(storeId: string, id: string, actor: AuthUser) {
    return this.on(storeId, actor, async (s) => {
      const cur = await this.detail(s, gid(id));
      await this.shop.remove(s.domain, s.token, cur.id);
      await this.record('collection.delete', s, cur.id, cur.title, actor, { handle: cur.handle });
      return { ok: true };
    });
  }

  async addProducts(storeId: string, id: string, body: unknown, actor: AuthUser) {
    const dto = parseOrThrow(productsSchema, body);
    const ids = [...new Set(dto.productIds)];
    return this.on(storeId, actor, async (s) => {
      const cur = await this.detail(s, gid(id));
      await addToCollection(this.shop, s.domain, s.token, cur.id, cur.sources, ids);
      await this.record('collection.products_added', s, cur.id, cur.title, actor, { count: ids.length });
      return { ok: true };
    });
  }

  async removeProducts(storeId: string, id: string, body: unknown, actor: AuthUser) {
    const dto = parseOrThrow(productsSchema, body);
    const ids = [...new Set(dto.productIds)];
    return this.on(storeId, actor, async (s) => {
      const cur = await this.detail(s, gid(id));
      await removeFromCollection(this.shop, s.domain, s.token, cur.id, cur.sources, ids);
      // Không tin mutation là đủ: sản phẩm có thể còn vào qua nguồn dùng chung không sửa được ở đây.
      const left = await settle(this.shop, s.domain, s.token, cur.id, ids, 'out');
      const removed = ids.length - left.size;
      if (removed) await this.record('collection.products_removed', s, cur.id, cur.title, actor, { count: removed });
      if (!removed) throw new ConflictException('Sản phẩm vẫn còn trong collection: có thể đến từ nguồn dùng chung hoặc collection con (cần sửa trên Shopify), hoặc Shopify chưa cập nhật xong. Tải lại trang để kiểm tra.');
      return { removed, skipped: left.size };
    });
  }

  // ---------------------------------------------------------------- nội bộ

  private async on<T>(storeId: string, actor: AuthUser, fn: (s: { store: Store; domain: string; token: string; currency: string }) => Promise<T>): Promise<T> {
    await this.access.assertAccess(actor, storeId);
    const store = await this.stores.get(storeId);
    if (store.status !== 'CONNECTED') throw new UnprocessableEntityException(`${store.name}: mất kết nối Shopify, Admin cần kiểm tra lại store`);
    try {
      const { domain, token } = await this.stores.getAccessToken(storeId);
      return await fn({ store, domain, token, currency: store.currency ?? 'USD' });
    } catch (err) {
      if (err instanceof ShopifyUserError) throw new UnprocessableEntityException(`Shopify từ chối: ${err.message}`);
      if (err instanceof ShopifyAuthError || err instanceof ShopifyRequestError) throw new BadGatewayException(err.message);
      throw err;
    }
  }

  private async detail(s: { domain: string; token: string }, id: string): Promise<CollectionDetail> {
    const c = await this.shop.detail(s.domain, s.token, id);
    if (!c) throw new NotFoundException('Không tìm thấy collection trên store (có thể đã bị xoá)');
    return c;
  }

  private async view(s: { store: Store; domain: string; token: string }, id: string) {
    const c = await this.detail(s, id);
    const { source, locked } = ruleSource(c.sources);
    const templates = await this.prisma.template.findMany({
      where: { status: 'ACTIVE', config: { path: ['defaults', 'collections'], array_contains: [c.handle] } },
      select: { name: true },
      orderBy: { name: 'asc' },
    });
    const { sources, ...rest } = c;
    const num = c.id.split('/').pop()!;
    return {
      ...rest,
      rules: { match: source?.match ?? 'ALL', conditions: source?.rules ?? [] },
      otherConditions: sources.flatMap((x) => x.otherConditions),
      /** Có nhiều nguồn điều kiện hoặc nguồn dùng chung: phải sửa trên Shopify. */
      rulesLocked: locked,
      templates: templates.map((t) => t.name),
      adminUrl: `https://admin.shopify.com/store/${s.domain.replace(/\.myshopify\.com$/, '')}/collections/${num}`,
      storefrontUrl: c.published ? `https://${s.domain}/collections/${c.handle}` : null,
    };
  }

  private async writeFields(s: { domain: string; token: string }, dto: Omit<z.output<typeof updateSchema>, 'rules'>, actor: AuthUser, cur?: CollectionDetail): Promise<CollectionWrite> {
    const out: CollectionWrite = {};
    if (dto.title !== undefined && dto.title !== cur?.title) out.title = dto.title;
    if (dto.handle && dto.handle !== cur?.handle) out.handle = dto.handle;
    if (dto.descriptionHtml !== undefined) out.descriptionHtml = dto.descriptionHtml;
    if (dto.sortOrder && dto.sortOrder !== cur?.sortOrder) out.sortOrder = dto.sortOrder;
    if (dto.seoTitle !== undefined || dto.seoDescription !== undefined) {
      out.seo = { title: dto.seoTitle ?? cur?.seoTitle ?? '', description: dto.seoDescription ?? cur?.seoDescription ?? '' };
    }
    if (dto.imageUploadId === null) {
      if (cur) out.image = null;
    } else if (dto.imageUploadId) {
      await this.uploads.assertUsable([dto.imageUploadId], actor);
      const u = await this.prisma.upload.findUniqueOrThrow({ where: { id: dto.imageUploadId } });
      const [src] = await this.catalog.stageImages(s.domain, s.token, [{ filename: u.filename, mimeType: u.mimeType, data: await this.uploads.read(u) }]);
      out.image = { src: src!, altText: dto.title ?? cur?.title ?? '' };
    }
    return out;
  }

  private ruleChanges(cur: CollectionDetail, next: Rules, currency: string): CollectionWrite {
    const { source, locked } = ruleSource(cur.sources);
    if (!source) {
      if (!next.conditions.length) return {};
      return { sourcesToCreate: [{ source: { title: SOURCE_TITLE, inclusion: { matchType: next.match, conditions: next.conditions.map((r) => toConditionInput(r, currency)) } } }] };
    }
    const known = new Set(source.rules.map((r) => r.id));
    if (next.conditions.some((r) => r.id && !known.has(r.id))) throw new ConflictException('Điều kiện đã thay đổi trên Shopify. Tải lại trang rồi sửa lại.');
    const diff = diffRules({ match: source.match, conditions: source.rules }, next, currency);
    // Không còn điều kiện nào thì ALL/ANY không có nghĩa, khỏi ghi.
    if (!diff || (!diff.conditionsToCreate.length && !diff.conditionsToDelete.length && !next.conditions.length && !source.otherConditions.length)) return {};
    if (locked) throw new BadRequestException(['Collection này có nhiều nguồn điều kiện, cần sửa điều kiện trên Shopify']);
    return { sourcesToUpdate: [{ condition: { id: source.id, inclusion: diff } }] };
  }

  private async publishQuietly(s: { domain: string; token: string }, id: string): Promise<string | null> {
    try {
      return (await this.shop.setPublished(s.domain, s.token, id, true)) ? null : 'Store không có kênh Online Store nên collection chưa hiện cho khách';
    } catch (err) {
      return `Đã tạo collection nhưng chưa đưa lên Online Store được: ${(err as Error).message}`;
    }
  }

  private record(action: string, s: { store: Store; domain: string }, id: string, title: string, actor: AuthUser, meta: Record<string, string | number | string[]> = {}) {
    return this.audit.record({ actorId: actor.id, action, targetType: 'collection', targetId: id, meta: { store: s.domain, title, ...meta } });
  }
}
