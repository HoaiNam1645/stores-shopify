import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { APP_ENV, type AppEnv } from '../common/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StoresService } from './stores.service.js';

export interface SyncResult {
  skipped: boolean;
  total: number;
  connected: number;
  failed: number;
}

/**
 * Job định kỳ (mặc định 10 phút, STORE_SYNC_MINUTES; 0 = tắt): làm mới trạng thái kết nối,
 * số sản phẩm và đơn hôm nay của mọi store. Chạy lần lượt từng store để không dồn rate limit.
 * Chỉ chạy một job tại một thời điểm trong một tiến trình; nhiều instance thì cần khoá dùng chung.
 */
@Injectable()
export class StoreSyncService implements OnApplicationBootstrap {
  private readonly logger = new Logger(StoreSyncService.name);
  private running = false;

  constructor(
    private readonly stores: StoresService,
    private readonly prisma: PrismaService,
    private readonly scheduler: SchedulerRegistry,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  onApplicationBootstrap() {
    const minutes = this.env.storeSyncMinutes;
    if (!minutes || minutes <= 0) {
      this.logger.log('Job làm mới store đang tắt (STORE_SYNC_MINUTES=0)');
      return;
    }
    const handle = setInterval(() => void this.runOnce(), minutes * 60_000);
    this.scheduler.addInterval('store-sync', handle);
    this.logger.log(`Job làm mới store chạy mỗi ${minutes} phút`);
  }

  async runOnce(): Promise<SyncResult> {
    if (this.running) return { skipped: true, total: 0, connected: 0, failed: 0 };
    this.running = true;
    const result: SyncResult = { skipped: false, total: 0, connected: 0, failed: 0 };
    try {
      const ids = (await this.prisma.store.findMany({ select: { id: true }, orderBy: { createdAt: 'asc' } })).map((s) => s.id);
      result.total = ids.length;
      for (const id of ids) {
        try {
          const store = await this.stores.sync(id);
          if (store.status === 'CONNECTED' && !store.lastError) result.connected++;
          else result.failed++;
        } catch (err) {
          // Store bị xoá giữa chừng hoặc lỗi không lường trước: ghi log, chạy tiếp store khác.
          result.failed++;
          this.logger.error(`Không làm mới được store ${id}`, err as Error);
        }
      }
      if (result.total) {
        this.logger.log(`Đã làm mới ${result.total} store: ${result.connected} tốt, ${result.failed} lỗi`);
      }
      return result;
    } finally {
      this.running = false;
    }
  }
}
