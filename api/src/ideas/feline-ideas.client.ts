import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { APP_ENV, type AppEnv } from '../common/env.js';

/** Hợp đồng API Feline (docs/macor-tiktok-products-api.md bên Feline). */
export interface FelineStore {
  store_id: number;
  store_name: string | null;
  shop_code: string;
  has_token: boolean;
  product_count: number;
  live_count: number;
  sold_30d: number;
  last_synced_at: string | null;
}

export interface FelineProduct {
  store_id: number;
  store_name: string | null;
  shop_code: string;
  product_id: string;
  title: string;
  status: string;
  image: string | null;
  price_min: number | null;
  price_max: number | null;
  currency: string | null;
  sku_count: number;
  /** Có từ khi Feline trả số theo ngày; bản cũ không có. */
  sold_today?: number;
  sold_yesterday?: number;
  sold_7d: number;
  sold_30d: number;
  orders_30d: number;
  per_day: number;
  synced_at: string | null;
}

export interface FelinePage {
  data: FelineProduct[];
  meta: { total: number; page: number; per_page: number; last_page: number };
}

export interface FelineProductDetail {
  product_id: string;
  store_id: number;
  platform: string;
  title: string;
  descriptionHtml: string | null;
  images: string[];
  size_chart: string | null;
  category: { id: string; name: string } | null;
  brand: string | null;
  options: { name: string; values: string[] }[];
  variants: {
    sku_id: string;
    sku: string | null;
    options: Record<string, string>;
    price: number | null;
    compare_at_price: number | null;
    inventory: number | null;
    image: string | null;
    sold_30d: number;
  }[];
  package: { weight_grams: number | null; length: number | null; width: number | null; height: number | null; unit: string | null } | null;
  sales: { sold_today?: number; sold_yesterday?: number; sold_7d: number; sold_30d: number };
  synced_at: string | null;
  warnings: string[];
}

/**
 * TikTok đôi khi trả giá trị option dạng số (ví dụ Design: 1, 2, 3). Đổi hết sang chuỗi
 * để phần khớp option và hiển thị không phải đoán kiểu.
 */
export function normalizeDetail(d: FelineProductDetail): FelineProductDetail {
  const str = (x: unknown): string => (x === null || x === undefined ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x as string | number | boolean));
  return {
    ...d,
    options: (d.options ?? []).map((o) => ({ ...o, name: str(o.name), values: (o.values ?? []).map(str) })),
    variants: (d.variants ?? []).map((v) => ({ ...v, options: Object.fromEntries(Object.entries(v.options ?? {}).map(([k, x]) => [k, str(x)])) })),
  };
}

/** Lỗi gọi Feline, thông báo hiển thị được cho người dùng (không chứa token). */
export class FelineError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Feline giới hạn 60 request/phút: giữ khoảng cách tối thiểu giữa hai lần gọi. */
const MIN_GAP_MS = 1100;

@Injectable()
export class FelineIdeasClient {
  private last = 0;

  constructor(@Inject(APP_ENV) private readonly env: AppEnv) {}

  /** Ném lỗi rõ ràng (503) nếu chưa cấu hình URL/token. */
  assertConfigured(): void {
    this.config();
  }

  get team(): string {
    return this.config().team;
  }

  private config() {
    if (!this.env.felineIdeas) throw new ServiceUnavailableException('Chưa cấu hình kết nối Feline (FELINE_IDEAS_URL, FELINE_IDEAS_TOKEN)');
    return this.env.felineIdeas;
  }

  private async get<T>(path: string, params: Record<string, string | number | undefined>): Promise<T> {
    const cfg = this.config();
    const qs = new URLSearchParams(Object.entries({ team: cfg.team, ...params }).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
    const url = `${cfg.url}${path}?${qs}`;
    for (let attempt = 1; ; attempt++) {
      const wait = this.last + MIN_GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      this.last = Date.now();
      let res: Response;
      try {
        res = await fetch(url, { headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(60_000) });
      } catch {
        if (attempt < 3) {
          await sleep(1000 * attempt);
          continue;
        }
        throw new FelineError('Không kết nối được Feline', 502);
      }
      if (res.ok) return (await res.json()) as T;
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        const after = Number(res.headers.get('Retry-After'));
        await sleep(after > 0 ? after * 1000 : 2000 * attempt);
        continue;
      }
      const body = (await res.json().catch(() => null)) as { message?: string } | null;
      throw new FelineError(this.explain(res.status, body?.message), res.status);
    }
  }

  /** Thông báo dễ hiểu; lỗi 500 của Feline có thể chứa đường dẫn file nên chỉ giữ câu đầu, cắt ngắn. */
  private explain(status: number, message?: string): string {
    if (status === 401) return 'Feline từ chối token (401): kiểm tra FELINE_IDEAS_TOKEN';
    if (status === 403) return 'Token Feline không được đọc team này (403)';
    if (status === 404) return 'Feline không tìm thấy dữ liệu (404)';
    if (status === 429) return 'Feline đang giới hạn tốc độ (429), thử lại sau ít phút';
    const short = (message ?? '').split(/,? called in /)[0]!.slice(0, 200);
    return `Feline lỗi ${status}${short ? `: ${short}` : ''}`;
  }

  stores(): Promise<FelineStore[]> {
    return this.get('/stores', {});
  }

  products(page: number, perPage = 100, status = 'ACTIVATE'): Promise<FelinePage> {
    return this.get('/products', { status, sort: 'newest', per_page: perPage, page });
  }

  product(storeId: number, productId: string, refresh = false): Promise<FelineProductDetail> {
    return this.get(`/products/${storeId}/${encodeURIComponent(productId)}`, { refresh: refresh ? 1 : undefined });
  }
}
