import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { Prisma } from '@prisma/client';
import { StoreAccessService } from '../access/store-access.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { APP_ENV, type AppEnv } from '../common/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StoresService } from '../stores/stores.service.js';
import { ShopifyCatalog } from './shopify-catalog.js';

export interface ProductSyncResult {
  stores: number;
  checked: number;
  changed: number;
  deleted: number;
  failed: string[];
}

/** Mở trang Lịch sử liên tục không gọi Shopify liên tục: một store đồng bộ tối đa mỗi phút. */
const ON_DEMAND_MIN_AGE_MS = 60_000;

/**
 * Đồng bộ sản phẩm đã đăng từ Shopify về Macor (Shopify là nguồn đúng):
 * trạng thái Active/Draft/Archived, sản phẩm đã xoá trên store, tên và handle sửa trực tiếp trên store.
 * Chạy định kỳ (PRODUCT_SYNC_MINUTES, mặc định 5) và khi mở trang Lịch sử.
 * Lượt đăng một store: tên và trạng thái Draft/Active của lượt đăng theo luôn store, để lần sửa sau
 * trong Macor không ghi đè thay đổi đã làm trên Shopify.
 */
@Injectable()
export class ProductSyncService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ProductSyncService.name);
  private readonly running = new Map<string, Promise<StoreResult>>();
  private readonly lastRun = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly stores: StoresService,
    private readonly catalog: ShopifyCatalog,
    private readonly access: StoreAccessService,
    private readonly scheduler: SchedulerRegistry,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  onApplicationBootstrap() {
    const minutes = this.env.productSyncMinutes;
    if (!minutes || minutes <= 0) return;
    const handle = setInterval(() => void this.syncAll(null, 0).catch((err) => this.logger.error('Lỗi đồng bộ sản phẩm', err as Error)), minutes * 60_000);
    this.scheduler.addInterval('product-sync', handle);
    this.logger.log(`Đồng bộ sản phẩm từ Shopify mỗi ${minutes} phút`);
  }

  /** Đồng bộ các store người dùng thấy (null = mọi store). minAgeMs: bỏ qua store vừa đồng bộ. */
  async syncAll(actor: AuthUser | null, minAgeMs = ON_DEMAND_MIN_AGE_MS): Promise<ProductSyncResult> {
    const where: Prisma.StoreWhereInput = { status: 'CONNECTED', ...(actor ? this.access.storeFilter(actor) : {}) };
    const stores = await this.prisma.store.findMany({ where, select: { id: true, name: true }, orderBy: { createdAt: 'asc' } });
    const total: ProductSyncResult = { stores: 0, checked: 0, changed: 0, deleted: 0, failed: [] };
    for (const s of stores) {
      const r = await this.syncStore(s.id, minAgeMs);
      if (r.skipped) continue;
      total.stores++;
      total.checked += r.checked;
      total.changed += r.changed;
      total.deleted += r.deleted;
      if (r.error) total.failed.push(`${s.name}: ${r.error}`);
    }
    return total;
  }

  /** Một store; hai lời gọi cùng lúc dùng chung một lần chạy. */
  syncStore(storeId: string, minAgeMs = 0): Promise<StoreResult> {
    const last = this.lastRun.get(storeId) ?? 0;
    if (minAgeMs > 0 && Date.now() - last < minAgeMs) return Promise.resolve({ skipped: true, checked: 0, changed: 0, deleted: 0 });
    const cur = this.running.get(storeId);
    if (cur) return cur;
    const p = this.run(storeId).finally(() => {
      this.running.delete(storeId);
      this.lastRun.set(storeId, Date.now());
    });
    this.running.set(storeId, p);
    return p;
  }

  private async run(storeId: string): Promise<StoreResult> {
    const result: StoreResult = { skipped: false, checked: 0, changed: 0, deleted: 0 };
    // Sản phẩm đã xoá trên Shopify không quay lại được: không hỏi lại.
    const targets = await this.prisma.listingTarget.findMany({
      where: { storeId, status: 'SUCCEEDED', productId: { not: null }, OR: [{ shopStatus: null }, { shopStatus: { not: 'DELETED' } }] },
      select: { id: true, listingId: true, productId: true, productHandle: true, shopStatus: true, shopTitle: true },
    });
    if (!targets.length) return result;
    let states: Awaited<ReturnType<ShopifyCatalog['productsState']>>;
    try {
      const { domain, token } = await this.stores.getAccessToken(storeId);
      states = await this.catalog.productsState(domain, token, targets.map((t) => t.productId!));
    } catch (err) {
      this.logger.warn(`Không đồng bộ được sản phẩm của store ${storeId}: ${(err as Error).message}`);
      return { ...result, error: 'không gọi được Shopify' };
    }

    const now = new Date();
    const touched = new Set<string>();
    for (const t of targets) {
      if (!states.has(t.productId!)) continue;
      result.checked++;
      const st = states.get(t.productId!);
      const data: Prisma.ListingTargetUpdateInput =
        st === null
          ? { shopStatus: 'DELETED', shopSyncedAt: now }
          : { shopStatus: st!.status, shopTitle: st!.title, productHandle: st!.handle || t.productHandle, shopSyncedAt: now };
      const changed = st === null ? t.shopStatus !== 'DELETED' : t.shopStatus !== st!.status || t.shopTitle !== st!.title || (!!st!.handle && t.productHandle !== st!.handle);
      if (st === null) result.deleted++;
      if (changed) {
        result.changed++;
        touched.add(t.listingId);
      }
      await this.prisma.listingTarget.update({ where: { id: t.id }, data });
    }
    for (const id of touched) await this.mirror(id);
    if (result.changed) this.logger.log(`Store ${storeId}: ${result.changed} sản phẩm đổi trên Shopify (${result.deleted} đã xoá)`);
    return result;
  }

  /** Lượt đăng một store: tên và Draft/Active theo store. Nhiều store thì mỗi store giữ trạng thái riêng. */
  private async mirror(listingId: string) {
    const l = await this.prisma.listing.findUnique({ where: { id: listingId }, include: { targets: true } });
    if (!l || l.targets.length !== 1) return;
    const t = l.targets[0]!;
    if (!t.shopStatus || t.shopStatus === 'DELETED') return;
    const input = (l.input ?? {}) as Record<string, unknown>;
    const data: Prisma.ListingUpdateInput = {};
    const nextInput = { ...input };
    if ((t.shopStatus === 'ACTIVE' || t.shopStatus === 'DRAFT') && t.shopStatus !== l.status) {
      data.status = t.shopStatus;
      nextInput.status = t.shopStatus;
    }
    if (t.shopTitle && t.shopTitle !== l.title) {
      data.title = t.shopTitle.slice(0, 255);
      nextInput.title = t.shopTitle.slice(0, 255);
    }
    if (!Object.keys(data).length) return;
    // Không đổi updatedAt/updatedBy như một lần sửa của người dùng: chỉ là đồng bộ.
    await this.prisma.listing.update({ where: { id: l.id }, data: { ...data, input: nextInput as Prisma.InputJsonValue, updatedAt: l.updatedAt } });
  }
}

interface StoreResult {
  skipped: boolean;
  checked: number;
  changed: number;
  deleted: number;
  error?: string;
}
