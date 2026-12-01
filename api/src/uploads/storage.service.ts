import { Inject, Injectable, Logger } from '@nestjs/common';
import { LocalDisk, S3Disk, type StorageDisk } from '@nestjs/storage';
import path from 'node:path';
import { APP_ENV, type AppEnv } from '../common/env.js';

/**
 * Lưu ảnh theo khoá (ví dụ "ab/<sha256>.jpg").
 * - Có cấu hình Spaces: lưu lên DigitalOcean Spaces dưới <SPACES_PREFIX>/uploads/, file riêng tư
 *   (chỉ đọc qua API, Shopify nhận ảnh qua staged upload).
 * - Không có: lưu ổ đĩa (dev, test).
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  readonly disk: StorageDisk;
  readonly kind: 'spaces' | 'local';

  constructor(@Inject(APP_ENV) env: AppEnv) {
    if (env.spaces) {
      const s = env.spaces;
      this.disk = new S3Disk({
        bucket: s.bucket,
        region: s.region,
        endpoint: s.endpoint,
        credentials: { accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey },
        prefix: `${s.prefix}/uploads/`,
        timeout: '60s',
      });
      this.kind = 'spaces';
      this.logger.log(`Ảnh lưu trên Spaces: ${s.bucket}/${s.prefix}/uploads/`);
    } else {
      this.disk = new LocalDisk({ root: path.resolve(env.uploadDir) });
      this.kind = 'local';
      if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) this.logger.warn('Chưa cấu hình Spaces (SPACES_*): ảnh lưu ổ đĩa');
    }
  }

  async put(key: string, data: Buffer, contentType?: string): Promise<void> {
    await this.disk.put(key, data, contentType ? { contentType, cacheControl: 'private, max-age=31536000, immutable' } : undefined);
  }

  get(key: string): Promise<Buffer> {
    return this.disk.getBuffer(key);
  }

  exists(key: string): Promise<boolean> {
    return this.disk.exists(key);
  }

  /** Xoá nhiều file; file không còn thì bỏ qua. */
  async delete(keys: string[]): Promise<void> {
    if (keys.length) await this.disk.delete(keys);
  }
}
