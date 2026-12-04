import sharp from 'sharp';
import { AiImageError, type AiErrorKind, type AiImageEdit, type AiImageResult } from '../src/board-archive/ai-image.client.js';

/** AI sửa ảnh giả: trả ảnh PNG đúng kích thước yêu cầu kèm số token, ghi lại các lần gọi. */
export class FakeAiImage {
  configured = true;
  model = 'fake-image-model';
  calls: AiImageEdit[] = [];
  /** Các lần gọi tiếp theo lỗi lần lượt theo danh sách này. */
  failures: { message: string; kind?: AiErrorKind; retryAfter?: number }[] = [];

  set failNext(message: string | null) {
    this.failures = message ? [{ message }] : [];
  }

  reset() {
    this.configured = true;
    this.calls = [];
    this.failures = [];
  }

  config() {
    if (!this.configured) throw new AiImageError('Chưa cấu hình AI sửa ảnh (OPENAI_API_KEY trong .env của API)', 503);
    return { key: 'k', baseUrl: 'http://fake', model: this.model, quality: 'high', concurrency: 2 };
  }

  async edit(input: AiImageEdit): Promise<AiImageResult> {
    this.calls.push(input);
    const f = this.failures.shift();
    if (f) throw new AiImageError(`AI sửa ảnh lỗi: ${f.message}`, 502, f.kind ?? 'other', f.retryAfter ?? null);
    const [w, h] = input.size === 'auto' ? [1024, 1024] : input.size.split('x').map(Number);
    const image = await sharp({ create: { width: w!, height: h!, channels: 3, background: '#3a3' } }).png().toBuffer();
    // 1000 token chữ + 2000 token ảnh vào, 3000 token ra = 0,005 + 0,016 + 0,09 = 0,111 USD.
    return { image, usage: { inputTokens: 3000, outputTokens: 3000, imageInputTokens: 2000 } };
  }
}
