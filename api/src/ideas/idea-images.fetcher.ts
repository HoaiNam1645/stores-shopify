import { Inject, Injectable } from '@nestjs/common';
import { APP_ENV, type AppEnv } from '../common/env.js';
import { MAX_IMAGE_BYTES } from '../uploads/uploads.service.js';
import { allowedImageUrl } from './idea-publish.js';
import { hostAllowed } from './list-idea-source.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class ImageFetchError extends Error {}

/**
 * Tải ảnh từ CDN TikTok. Link TikTok có chữ ký hết hạn, nên ảnh được tải về storage của Macor
 * ngay khi chuẩn bị đăng, không đưa thẳng link cho Shopify. Tách riêng để test thay bằng bản giả.
 */
@Injectable()
export class IdeaImageFetcher {
  private readonly hosts: string[];

  constructor(@Inject(APP_ENV) env: AppEnv) {
    // Ảnh sản phẩm List Ideas: host cấu hình cho List Ideas và CDN Shopify.
    this.hosts = [...(env.listIdeas?.imageHosts ?? []), 'cdn.shopify.com'];
  }

  private allowed(url: string): boolean {
    return allowedImageUrl(url) || hostAllowed(url, this.hosts);
  }

  async fetch(url: string): Promise<Buffer> {
    if (!this.allowed(url)) throw new ImageFetchError('link ảnh không thuộc CDN được phép'); 
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(30_000), redirect: 'follow' });
        if (!this.allowed(res.url || url)) throw new ImageFetchError('ảnh chuyển hướng ra ngoài CDN được phép');
        if (res.status === 403 || res.status === 404 || res.status === 410) throw new ImageFetchError(`CDN trả ${res.status} (link có thể đã hết hạn, làm mới sản phẩm rồi thử lại)`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const len = Number(res.headers.get('content-length') ?? 0);
        if (len > MAX_IMAGE_BYTES) throw new ImageFetchError('ảnh lớn hơn 20 MB');
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > MAX_IMAGE_BYTES) throw new ImageFetchError('ảnh lớn hơn 20 MB');
        return buf;
      } catch (err) {
        if (err instanceof ImageFetchError) throw err;
        if (attempt >= 3) throw new ImageFetchError(`không tải được (${(err as Error).name === 'TimeoutError' ? 'quá 30 giây' : (err as Error).message})`);
        await sleep(800 * attempt);
      }
    }
  }
}
