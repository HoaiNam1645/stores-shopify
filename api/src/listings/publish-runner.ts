import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { Prisma, type Listing, type ListingTarget } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { APP_ENV, type AppEnv } from '../common/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ShopifyAuthError, ShopifyRequestError } from '../stores/shopify.client.js';
import { StoresService } from '../stores/stores.service.js';
import { templateConfigSchema } from '../templates/template-config.js';
import { UploadsService } from '../uploads/uploads.service.js';
import { addToCollection, removeFromCollection, settle } from '../collections/collection-products.js';
import { ShopifyCollections } from '../collections/shopify-collections.js';
import { applyListing, buildProductSetInput, renderListingContent, stockMap, stockToWrite, type FileRef } from './listing-engine.js';
import { listingInputSchema } from './listing-input.js';
import { type Step, type StepKey } from './listing-steps.js';
import { ReviewPublisher } from './review-publisher.js';
import { LISTING_NS, PERSONALIZATION_KEY, ShopifyCatalog, ShopifyUserError } from './shopify-catalog.js';

const TICK_MS = 1000;
/** Số lần tìm handle trống (handle-2 … handle-20) khi handle đã có sản phẩm khác. */
const MAX_HANDLE_SUFFIX = 20;

class StepError extends Error {}

/**
 * Hàng đợi đăng sản phẩm, lưu trong Postgres (bảng listing_targets, status QUEUED).
 * - Nhận việc nguyên tử (updateMany QUEUED → RUNNING): nhiều tiến trình cũng không chạy trùng.
 * - Khởi động lại: việc đang RUNNING (do tắt máy giữa chừng) quay về QUEUED và chạy lại;
 *   chạy lại an toàn vì mọi bước đều idempotent.
 */
@Injectable()
export class PublishRunner implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PublishRunner.name);
  private timer: NodeJS.Timeout | null = null;
  private readonly active = new Set<Promise<void>>();
  private stopping = false;

  constructor(
    @Inject(APP_ENV) private readonly env: AppEnv,
    private readonly prisma: PrismaService,
    private readonly stores: StoresService,
    private readonly catalog: ShopifyCatalog,
    private readonly collections: ShopifyCollections,
    private readonly uploads: UploadsService,
    private readonly audit: AuditService,
    private readonly reviews: ReviewPublisher,
  ) {}

  async onApplicationBootstrap() {
    if (!this.env.publishWorker) return;
    const r = await this.prisma.listingTarget.updateMany({ where: { status: 'RUNNING' }, data: { status: 'QUEUED' } });
    if (r.count) this.logger.warn(`${r.count} lượt đăng dở dang được đưa lại vào hàng đợi`);
    this.timer = setInterval(() => void this.tick(), TICK_MS);
  }

  async onModuleDestroy() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await Promise.allSettled(this.active);
  }

  /** Lấy việc tới khi đủ số luồng. */
  private async tick() {
    while (!this.stopping && this.active.size < this.env.publishConcurrency) {
      const target = await this.claim();
      if (!target) return;
      const p = this.process(target).finally(() => this.active.delete(p));
      this.active.add(p);
    }
  }

  /** Chạy hết hàng đợi tuần tự rồi trả về (dùng trong test và script). */
  async drain(): Promise<number> {
    let n = 0;
    for (let t = await this.claim(); t; t = await this.claim()) {
      await this.process(t);
      n++;
    }
    return n;
  }

  private async claim(): Promise<ListingTarget | null> {
    for (let i = 0; i < 5; i++) {
      const next = await this.prisma.listingTarget.findFirst({ where: { status: 'QUEUED' }, orderBy: { queuedAt: 'asc' } });
      if (!next) return null;
      const r = await this.prisma.listingTarget.updateMany({
        where: { id: next.id, status: 'QUEUED' },
        data: { status: 'RUNNING', startedAt: new Date(), finishedAt: null, attempts: { increment: 1 } },
      });
      if (r.count) return this.prisma.listingTarget.findUnique({ where: { id: next.id } });
    }
    return null;
  }

  private async process(target: ListingTarget): Promise<void> {
    const steps = structuredClone(target.steps as unknown as Step[]);
    const save = (data: Prisma.ListingTargetUpdateInput = {}) =>
      this.prisma.listingTarget.update({ where: { id: target.id }, data: { ...data, steps: steps as unknown as Prisma.InputJsonValue } });
    const mark = async (key: StepKey, state: Step['state'], note: string | null = null) => {
      const s = steps.find((x) => x.key === key);
      if (!s) return;
      s.state = state;
      s.note = note;
      s.at = new Date().toISOString();
      await save();
    };
    let current: StepKey = 'prepare';
    const step = async <T>(key: StepKey, fn: () => Promise<{ result: T; note?: string | null; state?: Step['state'] }>): Promise<T> => {
      current = key;
      await mark(key, 'running');
      const r = await fn();
      await mark(key, r.state ?? 'done', r.note ?? null);
      return r.result;
    };

    try {
      const listing = await this.prisma.listing.findUniqueOrThrow({ where: { id: target.listingId } });
      if (!target.storeId) throw new StepError('Store đã bị xoá khỏi hệ thống');
      const store = await this.prisma.store.findUnique({ where: { id: target.storeId } });
      if (!store) throw new StepError('Store đã bị xoá khỏi hệ thống');
      await this.run(listing, target, store.name, step, save);
      // Vừa ghi lên Shopify: trạng thái và tên trên store đúng như lượt đăng.
      await save({ status: 'SUCCEEDED', error: null, finishedAt: new Date(), shopStatus: listing.status, shopTitle: listing.title, shopSyncedAt: new Date() });
    } catch (err) {
      const message = this.explain(err);
      if (!(err instanceof StepError || err instanceof ShopifyUserError || err instanceof ShopifyRequestError || err instanceof ShopifyAuthError)) {
        this.logger.error(`Lỗi khi đăng ${target.id} (${target.storeDomain})`, err as Error);
      }
      await mark(current, 'failed', message).catch(() => undefined);
      await save({ status: 'FAILED', error: message, finishedAt: new Date() }).catch(() => undefined);
      await this.audit.record({ actorId: null, action: 'listing.failed', targetType: 'listing', targetId: target.listingId, meta: { store: target.storeDomain, step: current, error: message } });
    }
  }

  private explain(err: unknown): string {
    if (err instanceof ShopifyUserError) return `Shopify từ chối: ${err.message}`;
    if (err instanceof ShopifyAuthError) return `${err.message}. Admin cần kiểm tra lại kết nối store.`;
    if (err instanceof StepError || err instanceof ShopifyRequestError) return err.message;
    return 'Lỗi hệ thống khi đăng. Thử lại; nếu vẫn lỗi, báo Admin.';
  }

  private async run(
    listing: Listing,
    target: ListingTarget,
    storeName: string,
    step: <T>(key: StepKey, fn: () => Promise<{ result: T; note?: string | null; state?: Step['state'] }>) => Promise<T>,
    save: (data?: Prisma.ListingTargetUpdateInput) => Promise<unknown>,
  ) {
    const config = templateConfigSchema.parse(listing.config);
    const input = listingInputSchema.parse(listing.input);
    const applied = applyListing(config, input, { templateCode: listing.templateCode, productCode: listing.productCode });
    if (!applied.active.length) throw new StepError('Không có biến thể nào để đăng');
    const d = applied.config.defaults;
    const storeId = target.storeId!;

    // 1. Chuẩn bị store
    const prep = await step('prepare', async () => {
      const { domain, token } = await this.stores.getAccessToken(storeId);
      await this.catalog.ensureDefinitions(domain, token);
      const notes: string[] = [];
      const publicationId = await this.catalog.onlineStorePublication(domain, token);
      if (!publicationId) notes.push('store không có kênh Online Store');
      let collections: { handle: string; id: string }[] = [];
      let smartCollections: { handle: string; id: string; title: string }[] = [];
      if (d.collections.length) {
        const r = await this.catalog.collectionsByHandle(domain, token, d.collections);
        collections = r.found.filter((c) => !c.smart).map((c) => ({ handle: c.handle, id: c.id }));
        smartCollections = r.found.filter((c) => c.smart).map((c) => ({ handle: c.handle, id: c.id, title: c.title }));
        if (r.missing.length) notes.push(`chưa có collection ${r.missing.join(', ')}`);
      }
      const location = d.trackInventory ? await this.catalog.defaultLocation(domain, token) : null;
      if (d.trackInventory && !location) throw new StepError('Không đọc được kho hàng (location) của store để ghi số lượng. Kiểm tra quyền read_locations của app.');
      let templateSuffix: string | null = d.themeTemplate || null;
      if (templateSuffix && (await this.catalog.themeTemplateExists(domain, token, templateSuffix)) === false) {
        notes.push(`theme không có template product.${templateSuffix}, dùng template mặc định`);
        templateSuffix = null;
      }
      // Handle: sản phẩm đã có thì giữ handle cũ (không làm gãy link); tạo mới thì tránh handle của sản phẩm khác.
      let handle = target.productHandle ?? listing.handle;
      let productId = target.productId;
      if (!productId) {
        const mine = await this.catalog.productByListing(domain, token, listing.id);
        if (mine) {
          productId = mine.id;
          handle = mine.handle;
        } else {
          for (let n = 1; ; n++) {
            const candidate = n === 1 ? listing.handle : `${listing.handle}-${n}`;
            const p = await this.catalog.productByHandle(domain, token, candidate);
            if (!p || p.listingId === listing.id) {
              handle = candidate;
              if (n > 1) notes.push(`handle “${listing.handle}” đã có sản phẩm khác, dùng “${candidate}”`);
              break;
            }
            if (n >= MAX_HANDLE_SUFFIX) throw new StepError(`Handle “${listing.handle}” và ${MAX_HANDLE_SUFFIX - 1} biến thể -2…-${MAX_HANDLE_SUFFIX} đều đã có sản phẩm. Đổi tên sản phẩm.`);
          }
        }
      }
      await save({ productId, productHandle: handle });
      return { result: { domain, token, publicationId, collections, location, smartCollections, templateSuffix, handle, productId }, note: notes.length ? `Lưu ý: ${notes.join('; ')}` : null };
    });

    // 2. Ảnh: chỉ tải ảnh chưa có trên store này.
    const media: Record<string, string> = { ...(target.media as Record<string, string> | null) };
    const files = await step('images', async () => {
      const refs = new Map<string, FileRef>();
      const need = input.images.filter((i) => !media[i.uploadId]);
      for (const i of input.images) if (media[i.uploadId]) refs.set(i.uploadId, { id: media[i.uploadId]! });
      if (need.length) {
        const rows = await this.prisma.upload.findMany({ where: { id: { in: need.map((i) => i.uploadId) } } });
        const staged = await this.catalog.stageImages(
          prep.domain,
          prep.token,
          await Promise.all(
            need.map(async (i) => {
              const u = rows.find((r) => r.id === i.uploadId);
              if (!u) throw new StepError('Ảnh đã bị xoá khỏi storage; tải lại ảnh rồi sửa sản phẩm');
              return { filename: u.filename, mimeType: u.mimeType, data: await this.uploads.read(u) };
            }),
          ),
        );
        need.forEach((i, n) => refs.set(i.uploadId, { originalSource: staged[n]! }));
      }
      const reused = input.images.length - need.length;
      return { result: refs, note: reused ? `${need.length} ảnh mới, dùng lại ${reused} ảnh đã có` : null, state: input.images.length ? 'done' : 'skipped' };
    });

    // 3. productSet
    const content = renderListingContent(applied.config, applied.analysis, { title: listing.title, templateName: listing.templateName, templateCode: listing.templateCode, storeName, descriptionHtml: input.descriptionHtml });
    // Sản phẩm chưa có trên store thì số đã ghi trước đó (nếu có) không còn giá trị.
    const written = prep.productId ? ((target.stock as Record<string, number> | null) ?? {}) : {};
    const stockKeys = stockToWrite(applied.active, written);
    const productSetInput = () => {
      const i = buildProductSetInput({ config: applied.config, active: applied.active, content, title: listing.title, handle: prep.handle, status: listing.status, images: input.images, files, stock: prep.location ? { locationId: prep.location.id, keys: stockKeys } : null });
      return { ...i, templateSuffix: prep.templateSuffix };
    };
    const productId = await step('product', async () => {
      try {
        const id = await this.catalog.productSet(prep.domain, prep.token, productSetInput(), listing.id);
        const note = !d.trackInventory
          ? null
          : stockKeys.size
            ? `Ghi kho cho ${stockKeys.size} biến thể tại ${prep.location!.name}${stockKeys.size < applied.active.length ? '; các biến thể khác giữ số đang có trên store' : ''}`
            : 'Số lượng kho giữ nguyên như trên store';
        return { result: id, note };
      } catch (err) {
        // Ảnh cũ bị người bán xoá trên Shopify: tải lại toàn bộ ảnh rồi thử một lần nữa.
        if (err instanceof ShopifyUserError && /file|media/i.test(err.message) && Object.keys(media).length) {
          await save({ media: {} });
          throw new StepError('Ảnh cũ trên Shopify không còn; đã xoá liên kết ảnh, bấm Thử lại để tải ảnh lên lại');
        }
        throw err;
      }
    });
    await save({ productId, stock: stockMap(applied.active) });

    // 4. Chờ Shopify xử lý ảnh, ghi lại id ảnh để lần sau dùng lại.
    await step('media', async () => {
      if (!input.images.length) return { result: null, state: 'skipped' as const };
      const list = await this.catalog.waitMedia(prep.domain, prep.token, productId);
      if (list.length === input.images.length) {
        input.images.forEach((img, n) => (media[img.uploadId] = list[n]!.id));
        await save({ media: media as Prisma.InputJsonValue });
      }
      const failed = list.map((m, n) => ({ m, n })).filter(({ m }) => m.status === 'FAILED');
      if (failed.length) {
        for (const { n } of failed) delete media[input.images[n]!.uploadId];
        await save({ media: media as Prisma.InputJsonValue });
        throw new StepError(`Shopify không xử lý được ảnh ${failed.map(({ n }) => n + 1).join(', ')}: ${failed.flatMap(({ m }) => m.errors).join('; ') || 'ảnh lỗi'}`);
      }
      const pending = list.filter((m) => m.status !== 'READY').length;
      return { result: null, note: pending ? `Shopify vẫn đang xử lý ${pending} ảnh, sẽ tự xong` : `${list.length} ảnh sẵn sàng` };
    });

    // 5. Form cá nhân hoá (metafieldsSet: không đụng metafield khác của sản phẩm).
    await step('personalize', async () => {
      const p = applied.config.personalization;
      await this.catalog.setMetafields(prep.domain, prep.token, [
        {
          ownerId: productId,
          namespace: LISTING_NS,
          key: PERSONALIZATION_KEY,
          type: 'json',
          value: JSON.stringify({ version: 1, enabled: p.enabled && p.fields.length > 0, title: p.title, fields: p.enabled ? p.fields : [], template: listing.templateCode }),
        },
      ]);
      return { result: null, note: p.enabled && p.fields.length ? `${p.fields.length} trường` : 'Template không có form, ghi trạng thái tắt' };
    });

    // 6. Review nguồn List Ideas. Upsert theo handle để thử lại không tạo trùng.
    await step('reviews', async () => {
      const count = await this.reviews.publish(listing, prep.domain, prep.token, productId);
      return count
        ? { result: null, note: `${count} đánh giá ngẫu nhiên` }
        : { result: null, state: 'skipped' as const, note: 'Đã tắt hoặc chưa tìm được nguồn review phù hợp' };
    });

    // 7. Collection: gắn những cái đã chọn; chỉ gỡ cái do hệ thống gắn trước đây mà nay bỏ chọn,
    //    không đụng collection người bán tự thêm trên Shopify.
    await step('collections', async () => {
      const before = (target.collections as Record<string, string> | null) ?? {};
      const wanted = new Set(d.collections);
      const ids = prep.collections.map((c) => c.id);
      const found = new Set([...ids, ...prep.smartCollections.map((c) => c.id)]);
      // Handle vẫn chọn nhưng lần này không tìm thấy (đổi handle trên store): giữ liên kết cũ.
      const joined = Object.fromEntries([...Object.entries(before).filter(([handle]) => wanted.has(handle)), ...prep.collections.map((c) => [c.handle, c.id])]) as Record<string, string>;

      const leave = Object.entries(before).filter(([handle, id]) => !wanted.has(handle) && !found.has(id));
      for (const [, id] of leave) {
        const c = await this.collections.detail(prep.domain, prep.token, id);
        // Collection tự động: chỉ bỏ phần chọn tay; sản phẩm khớp điều kiện vẫn ở lại như Shopify tự xếp.
        if (c?.kind === 'SMART') await removeFromCollection(this.collections, prep.domain, prep.token, id, c.sources, [productId], false);
        else await this.catalog.leaveCollections(prep.domain, prep.token, productId, [id]);
      }
      if (ids.length) await this.catalog.joinCollections(prep.domain, prep.token, productId, ids);

      // Collection tự động: khớp điều kiện thì Shopify tự xếp; không khớp thì thêm tay, vì người đăng đã chọn.
      const auto: string[] = [];
      const pinned: string[] = [];
      for (const c of prep.smartCollections) {
        if ((await settle(this.collections, prep.domain, prep.token, c.id, [productId], 'in')).size) {
          auto.push(c.title);
          continue;
        }
        const detail = await this.collections.detail(prep.domain, prep.token, c.id);
        if (!detail) continue;
        await addToCollection(this.collections, prep.domain, prep.token, c.id, detail.sources, [productId]);
        joined[c.handle] = c.id;
        pinned.push(c.title);
        // Ghi ngay: bước sau lỗi thì lần chạy lại vẫn biết collection nào do hệ thống gắn.
        await save({ collections: joined });
      }
      await save({ collections: joined });

      const notes = [
        ids.length ? `${ids.length} collection` : null,
        leave.length ? `đã gỡ khỏi ${leave.map(([handle]) => handle).join(', ')}` : null,
        auto.length ? `có trong collection tự động ${auto.join(', ')}` : null,
        pinned.length ? `không khớp điều kiện của ${pinned.join(', ')} nên đã thêm tay` : null,
      ].filter(Boolean);
      if (!notes.length) return { result: null, state: 'skipped' as const, note: d.collections.length ? 'Store chưa có collection nào đã chọn' : 'Không gắn collection' };
      return { result: null, note: notes.join('; ') };
    });

    // 8. Online Store
    await step('publish', async () => {
      if (!prep.publicationId) return { result: null, state: 'skipped' as const, note: 'Store không có kênh Online Store' };
      await this.catalog.publish(prep.domain, prep.token, productId, prep.publicationId);
      return { result: null, note: listing.status === 'DRAFT' ? 'Sản phẩm Draft: hiện trên store khi chuyển sang Active' : 'Đang hiện trên Online Store' };
    });

    const info = await this.catalog.productInfo(prep.domain, prep.token, productId);
    await save({ productHandle: info?.handle ?? prep.handle });
  }
}
