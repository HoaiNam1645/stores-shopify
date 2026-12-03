import { ImageFetchError } from '../src/ideas/idea-images.fetcher.js';
import { allowedImageUrl, imageKey } from '../src/ideas/idea-publish.js';
import { png } from './png.js';

/** CDN TikTok giả: mỗi đường dẫn một PNG riêng (theo đường dẫn, bỏ query); có thể làm lỗi từng ảnh. */
export class FakeImages {
  calls: string[] = [];
  fail = new Set<string>();

  reset() {
    this.calls = [];
    this.fail.clear();
  }

  async fetch(url: string): Promise<Buffer> {
    this.calls.push(url);
    if (!allowedImageUrl(url) && !url.startsWith('https://cdn.shopify.com/')) throw new ImageFetchError('link ảnh không thuộc CDN được phép');
    const key = imageKey(url);
    if ([...this.fail].some((f) => key.includes(f))) throw new ImageFetchError('CDN trả 403 (link có thể đã hết hạn, làm mới sản phẩm rồi thử lại)');
    let seed = 0;
    for (const ch of key) seed = (seed * 31 + ch.charCodeAt(0)) % 251;
    return png(32, 32, seed);
  }
}
