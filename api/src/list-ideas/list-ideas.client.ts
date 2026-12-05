import { HttpException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { APP_ENV, type AppEnv } from '../common/env.js';

/** Dữ liệu thô từ nguồn List Ideas (chỉ các trường dùng tới). */
export interface RawMoney {
  amount: number;
  divisor: number;
  currency_code: string;
}

export interface RawImage {
  listing_image_id: number;
  url_570xN?: string;
  url_fullxfull?: string;
  rank?: number;
}

export interface RawShop {
  shop_id: number;
  shop_name: string;
  title?: string | null;
  url?: string | null;
  icon_url_fullxfull?: string | null;
  currency_code?: string | null;
  transaction_sold_count?: number | null;
  review_count?: number | null;
  review_average?: number | null;
  listing_active_count?: number | null;
  created_timestamp?: number | null;
}

export interface RawListing {
  listing_id: number;
  shop_id: number;
  title: string;
  description?: string | null;
  url?: string | null;
  price: RawMoney;
  num_favorers?: number | null;
  tags?: string[] | null;
  has_variations?: boolean | null;
  is_personalizable?: boolean | null;
  created_timestamp?: number | null;
  original_creation_timestamp?: number | null;
  state?: string;
  images?: RawImage[];
  shop?: RawShop;
}

export interface RawReview {
  created_timestamp?: number | null;
  rating?: number | null;
  /** Nội dung đánh giá (có thể rỗng). */
  review?: string | null;
  language?: string | null;
  /** Ảnh người mua gửi kèm (tối đa một ảnh). */
  image_url_fullxfull?: string | null;
}

export interface Page<T> {
  count: number;
  results: T[];
}

export type SearchSort = 'relevance' | 'newest' | 'price_asc' | 'price_desc';

/** Lỗi gọi nguồn List Ideas; thông báo hiển thị được (không chứa khoá). */
export class ListIdeasError extends HttpException {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Client nguồn List Ideas: chỉ các endpoint đọc công khai (khoá app trong header, không cần người dùng đăng nhập).
 * Địa chỉ API và khoá nằm trong env (LIST_IDEAS_*). Thử lại khi bị giới hạn tốc độ (429) hoặc lỗi 5xx.
 */
@Injectable()
export class ListIdeasClient {
  constructor(@Inject(APP_ENV) private readonly env: AppEnv) {}

  private config() {
    if (!this.env.listIdeas) throw new ServiceUnavailableException('Chưa cấu hình nguồn List Ideas (LIST_IDEAS_API_URL, LIST_IDEAS_KEY, LIST_IDEAS_SECRET)');
    return this.env.listIdeas;
  }

  assertConfigured(): void {
    this.config();
  }

  /** Host ảnh được phép tải về (theo env). */
  imageHosts(): string[] {
    return this.env.listIdeas?.imageHosts ?? [];
  }

  private async get<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
    const cfg = this.config();
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)]));
    const url = `${cfg.url}${path}${qs.size ? `?${qs}` : ''}`;
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await fetch(url, { headers: { 'x-api-key': `${cfg.key}:${cfg.secret}`, Accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
      } catch {
        if (attempt < 3) {
          await sleep(800 * attempt);
          continue;
        }
        throw new ListIdeasError('Không kết nối được nguồn List Ideas', 502);
      }
      if (res.ok) return (await res.json()) as T;
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        const after = Number(res.headers.get('retry-after'));
        await sleep(after > 0 ? after * 1000 : 1500 * attempt);
        continue;
      }
      throw new ListIdeasError(this.explain(res.status), res.status === 404 ? 404 : 502);
    }
  }

  private explain(status: number): string {
    if (status === 401 || status === 403) return `Nguồn List Ideas từ chối khoá (${status}): kiểm tra LIST_IDEAS_KEY, LIST_IDEAS_SECRET`;
    if (status === 404) return 'Không tìm thấy trên nguồn List Ideas (có thể đã ngừng bán)';
    if (status === 429) return 'Nguồn List Ideas đang giới hạn tốc độ, thử lại sau ít phút';
    return `Nguồn List Ideas lỗi ${status}`;
  }

  search(keywords: string, opts: { limit: number; offset: number; sort: SearchSort; minPrice?: number; maxPrice?: number }) {
    const sort = { relevance: ['score', 'desc'], newest: ['created', 'desc'], price_asc: ['price', 'asc'], price_desc: ['price', 'desc'] }[opts.sort];
    return this.get<Page<RawListing>>('/listings/active', {
      keywords,
      limit: opts.limit,
      offset: opts.offset,
      sort_on: sort[0],
      sort_order: sort[1],
      min_price: opts.minPrice,
      max_price: opts.maxPrice,
    });
  }

  /** Nhiều listing một lần (tối đa 100), kèm ảnh và shop. */
  listings(ids: string[]) {
    if (!ids.length) return Promise.resolve({ count: 0, results: [] } as Page<RawListing>);
    return this.get<Page<RawListing>>('/listings/batch', { listing_ids: ids.slice(0, 100).join(','), includes: 'Images,Shop' });
  }

  listing(id: string) {
    return this.get<RawListing>(`/listings/${encodeURIComponent(id)}`, { includes: 'Images,Shop' });
  }

  findShops(name: string) {
    return this.get<Page<RawShop>>('/shops', { shop_name: name, limit: 25 });
  }

  shop(shopId: string) {
    return this.get<RawShop>(`/shops/${encodeURIComponent(shopId)}`);
  }

  shopListings(shopId: string, opts: { limit: number; offset: number; sort: SearchSort; keywords?: string }) {
    const sort = { relevance: ['score', 'desc'], newest: ['created', 'desc'], price_asc: ['price', 'asc'], price_desc: ['price', 'desc'] }[opts.sort];
    return this.get<Page<RawListing>>(`/shops/${encodeURIComponent(shopId)}/listings/active`, {
      limit: opts.limit,
      offset: opts.offset,
      sort_on: sort[0],
      sort_order: sort[1],
      keywords: opts.keywords,
    });
  }

  /** Đánh giá của sản phẩm, mới nhất trước; tối đa 100 mỗi trang. */
  reviews(listingId: string, limit = 100, offset = 0) {
    return this.get<Page<RawReview>>(`/listings/${encodeURIComponent(listingId)}/reviews`, { limit, offset: offset || undefined });
  }
}
