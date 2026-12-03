import { HttpException, HttpStatus, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { APP_ENV, type AppEnv } from '../common/env.js';

export class AiImageError extends HttpException {
  constructor(message: string, status: number = HttpStatus.BAD_GATEWAY) {
    super(message, status);
  }
}

export interface AiImageEdit {
  /** Ảnh gốc (PNG). */
  image: Buffer;
  prompt: string;
  /** "WIDTHxHEIGHT" hoặc "auto". */
  size: string;
}

/** AI sửa ảnh: OpenAI Images, endpoint edits. Trả ảnh PNG. */
@Injectable()
export class AiImageClient {
  constructor(@Inject(APP_ENV) private readonly env: AppEnv) {}

  /** Cấu hình hiện tại; chưa có khoá thì báo lỗi rõ ràng. */
  config() {
    const c = this.env.aiImage;
    if (!c) throw new ServiceUnavailableException('Chưa cấu hình AI sửa ảnh (OPENAI_API_KEY trong .env của API)');
    return c;
  }

  get configured(): boolean {
    return !!this.env.aiImage;
  }

  get model(): string | null {
    return this.env.aiImage?.model ?? null;
  }

  async edit(input: AiImageEdit): Promise<Buffer> {
    const c = this.config();
    const form = new FormData();
    form.append('model', c.model);
    form.append('prompt', input.prompt);
    form.append('image[]', new Blob([new Uint8Array(input.image)], { type: 'image/png' }), 'design.png');
    form.append('size', input.size);
    form.append('quality', c.quality);
    form.append('n', '1');
    form.append('output_format', 'png');
    let res: Response;
    try {
      res = await fetch(`${c.baseUrl}/images/edits`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${c.key}` },
        body: form,
        signal: AbortSignal.timeout(300_000),
      });
    } catch (err) {
      throw new AiImageError(`Không gọi được AI sửa ảnh: ${(err as Error).message}`);
    }
    const text = await res.text();
    let json: { data?: { b64_json?: string }[]; error?: { message?: string } } = {};
    try {
      json = JSON.parse(text);
    } catch {
      // Trả về không phải JSON: báo theo mã lỗi.
    }
    if (!res.ok) {
      const msg = json.error?.message ?? `HTTP ${res.status}`;
      throw new AiImageError(`AI sửa ảnh lỗi: ${msg}`.slice(0, 500), res.status === 429 ? HttpStatus.TOO_MANY_REQUESTS : HttpStatus.BAD_GATEWAY);
    }
    const b64 = json.data?.[0]?.b64_json;
    if (!b64) throw new AiImageError('AI sửa ảnh không trả ảnh');
    return Buffer.from(b64, 'base64');
  }
}
