import sharp from 'sharp';
import { AiImageError, type AiImageEdit } from '../src/board-archive/ai-image.client.js';

/** AI sửa ảnh giả: trả ảnh PNG đúng kích thước yêu cầu, ghi lại các lần gọi. */
export class FakeAiImage {
  configured = true;
  model = 'fake-image-model';
  calls: AiImageEdit[] = [];
  /** Lần gọi tiếp theo lỗi với thông báo này. */
  failNext: string | null = null;

  reset() {
    this.configured = true;
    this.calls = [];
    this.failNext = null;
  }

  config() {
    if (!this.configured) throw new AiImageError('Chưa cấu hình AI sửa ảnh (OPENAI_API_KEY trong .env của API)', 503);
    return { key: 'k', baseUrl: 'http://fake', model: this.model, quality: 'high', concurrency: 2 };
  }

  async edit(input: AiImageEdit): Promise<Buffer> {
    this.calls.push(input);
    if (this.failNext) {
      const msg = this.failNext;
      this.failNext = null;
      throw new AiImageError(`AI sửa ảnh lỗi: ${msg}`);
    }
    const [w, h] = input.size === 'auto' ? [1024, 1024] : input.size.split('x').map(Number);
    return sharp({ create: { width: w!, height: h!, channels: 3, background: '#3a3' } }).png().toBuffer();
  }
}
