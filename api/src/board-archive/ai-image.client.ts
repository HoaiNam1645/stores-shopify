import { HttpException, HttpStatus, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { APP_ENV, type AppEnv } from '../common/env.js';
import type { AiUsage } from './archive-refresh.js';

/**
 * Loại lỗi để hàng đợi xử lý:
 * - rate: bị giới hạn tốc độ → chờ rồi chạy lại (không mất phí);
 * - stop: key sai / hết tiền / chưa được phép dùng model → dừng cả hàng đợi, chờ người xử lý;
 * - other: lỗi riêng ảnh này (bị chặn nội dung, ảnh hỏng, máy chủ AI lỗi…) → đánh dấu lỗi.
 */
export type AiErrorKind = 'rate' | 'stop' | 'other';

export class AiImageError extends HttpException {
  constructor(
    message: string,
    status: number = HttpStatus.BAD_GATEWAY,
    readonly kind: AiErrorKind = 'other',
    /** Giây nên chờ trước khi thử lại (lỗi rate). */
    readonly retryAfter: number | null = null,
  ) {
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

export interface AiImageResult {
  image: Buffer;
  /** null = AI không trả số token. */
  usage: AiUsage | null;
}

interface OpenAiUsage {
  input_tokens?: number;
  output_tokens?: number;
  input_tokens_details?: { image_tokens?: number; text_tokens?: number };
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

export function usageOf(u: OpenAiUsage | undefined): AiUsage | null {
  if (!u || (u.input_tokens == null && u.output_tokens == null)) return null;
  const input = num(u.input_tokens);
  const details = u.input_tokens_details;
  // Không có phần tách chữ / ảnh: coi phần đầu vào trừ chữ là ảnh (an toàn: giá ảnh cao hơn).
  const image = details?.image_tokens != null ? num(details.image_tokens) : details?.text_tokens != null ? Math.max(0, input - num(details.text_tokens)) : input;
  return { inputTokens: input, outputTokens: num(u.output_tokens), imageInputTokens: Math.min(input, image) };
}

/** Phân loại lỗi trả về của OpenAI. */
export function classifyAiError(status: number, code: string | undefined, message: string, retryAfter: string | null): { kind: AiErrorKind; retryAfter: number | null } {
  const text = `${code ?? ''} ${message}`.toLowerCase();
  if (status === 401 || status === 403) return { kind: 'stop', retryAfter: null };
  if (/insufficient_quota|billing_hard_limit|billing_not_active|exceeded your current quota/.test(text)) return { kind: 'stop', retryAfter: null };
  if (status === 429) {
    const s = Number(retryAfter);
    return { kind: 'rate', retryAfter: Number.isFinite(s) && s > 0 ? Math.min(s, 600) : null };
  }
  return { kind: 'other', retryAfter: null };
}

/** AI sửa ảnh: OpenAI Images, endpoint edits. Trả ảnh PNG và số token. */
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

  async edit(input: AiImageEdit): Promise<AiImageResult> {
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
    let json: { data?: { b64_json?: string }[]; usage?: OpenAiUsage; error?: { message?: string; code?: string } } = {};
    try {
      json = JSON.parse(text);
    } catch {
      // Trả về không phải JSON: báo theo mã lỗi.
    }
    if (!res.ok) {
      const msg = json.error?.message ?? `HTTP ${res.status}`;
      const c2 = classifyAiError(res.status, json.error?.code, msg, res.headers.get('retry-after'));
      throw new AiImageError(`AI sửa ảnh lỗi: ${msg}`.slice(0, 500), res.status === 429 ? HttpStatus.TOO_MANY_REQUESTS : HttpStatus.BAD_GATEWAY, c2.kind, c2.retryAfter);
    }
    const b64 = json.data?.[0]?.b64_json;
    if (!b64) throw new AiImageError('AI sửa ảnh không trả ảnh');
    return { image: Buffer.from(b64, 'base64'), usage: usageOf(json.usage) };
  }
}
