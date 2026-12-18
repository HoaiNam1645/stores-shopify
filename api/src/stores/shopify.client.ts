import { Inject, Injectable } from '@nestjs/common';
import { APP_ENV, type AppEnv } from '../common/env.js';

/** Scope MVP cần (xem tài liệu MVP, mục Kỹ thuật). */
export const REQUIRED_SCOPES = [
  'write_products',
  'write_publications',
  'write_files',
  'write_metaobjects',
  'read_themes',
  'read_orders',
  'read_reports',
] as const;

/** Sai Client ID/Secret, app chưa cài hoặc đã gỡ, token bị từ chối. */
export class ShopifyAuthError extends Error {}
/** Không tới được store, store không tồn tại, hoặc Shopify trả lỗi khác. */
export class ShopifyRequestError extends Error {
  constructor(
    message: string,
    /** Không rõ Shopify đã thực hiện lệnh hay chưa (mất kết nối, lỗi 5xx). */
    public readonly uncertain = false,
  ) {
    super(message);
  }
}

export interface TokenResult {
  accessToken: string;
  expiresAt: Date | null;
}

export interface StoreInspection {
  token: TokenResult;
  shopName: string;
  currency: string;
  timezone: string;
  grantedScopes: string[];
  missingScopes: string[];
  productsCount: number | null;
  ordersToday: number | null;
  themeName: string | null;
}

const DOMAIN_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

/** Nhận "store-a", "store-a.myshopify.com", "https://store-a.myshopify.com/admin" → "store-a.myshopify.com". */
export function normalizeDomain(input: string): string | null {
  let d = input.trim().toLowerCase();
  d = d.replace(/^https?:\/\//, '').split('/')[0] ?? '';
  if (!d.includes('.')) d = `${d}.myshopify.com`;
  return DOMAIN_RE.test(d) ? d : null;
}

export function computeMissingScopes(granted: string[]): string[] {
  const set = new Set(granted);
  return REQUIRED_SCOPES.filter(
    (s) => !set.has(s) && !(s.startsWith('read_') && set.has(`write_${s.slice(5)}`)),
  );
}

/** Thời điểm 00:00 hôm nay theo múi giờ của store, dưới dạng UTC. */
export function startOfDayInZone(now: Date, timeZone: string): Date {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  const y = Number(parts.year);
  const m = Number(parts.month) - 1;
  const d = Number(parts.day);
  const wallAsUtc = Date.UTC(y, m, d, Number(parts.hour), Number(parts.minute), Number(parts.second));
  const offset = wallAsUtc - Math.floor(now.getTime() / 1000) * 1000;
  return new Date(Date.UTC(y, m, d) - offset);
}

export interface GraphqlError {
  message: string;
  extensions?: { code?: string };
}

export interface GraphqlResult<T> {
  data: T | null;
  errors: GraphqlError[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const backoff = (attempt: number) => Math.min(8000, 1000 * 2 ** (attempt - 1));

@Injectable()
export class ShopifyClient {
  constructor(@Inject(APP_ENV) private readonly env: AppEnv) {}

  async requestToken(domain: string, clientId: string, clientSecret: string): Promise<TokenResult> {
    let res: Response;
    try {
      res = await fetch(`https://${domain}/admin/oauth/access_token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new ShopifyRequestError(`Không kết nối được tới ${domain}`);
    }
    if (res.status === 404 || (res.status >= 300 && res.status < 400)) {
      throw new ShopifyRequestError(`Không tìm thấy store ${domain}`);
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      throw new ShopifyAuthError('Client ID hoặc Client Secret không đúng, hoặc app chưa được cài trên store');
    }
    if (!res.ok) throw new ShopifyRequestError(`Shopify trả lỗi ${res.status} khi lấy token`);
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new ShopifyRequestError('Shopify không trả access token');
    return {
      accessToken: body.access_token,
      expiresAt: body.expires_in ? new Date(Date.now() + body.expires_in * 1000) : null,
    };
  }

  /**
   * Gọi Admin GraphQL. Tự chờ và gọi lại khi:
   * - Shopify báo THROTTLED (hết điểm chi phí): chờ đủ điểm theo restoreRate;
   * - HTTP 429 / 5xx hoặc mất kết nối: chờ tăng dần 1s, 2s, 4s…
   * Gọi lại là an toàn với mutation idempotent (productSet theo customId, metafieldsSet, publishablePublish,
   * collectionsToJoin, stagedUploadsCreate). Mutation tạo mới (collectionCreate…) phải truyền once: mất kết nối hoặc
   * lỗi 5xx thì không gửi lại, vì Shopify có thể đã tạo xong; chỉ gửi lại khi bị giới hạn tốc độ (chắc chắn chưa chạy).
   */
  async graphql<T>(domain: string, token: string, query: string, variables?: Record<string, unknown>, opts: { once?: boolean } = {}): Promise<GraphqlResult<T>> {
    const maxAttempts = 6;
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await fetch(`https://${domain}/admin/api/${this.env.shopifyApiVersion}/graphql.json`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
          body: JSON.stringify({ query, variables }),
          signal: AbortSignal.timeout(30000),
        });
      } catch {
        if (attempt < 3 && !opts.once) {
          await sleep(backoff(attempt));
          continue;
        }
        throw new ShopifyRequestError(`Không kết nối được tới ${domain}`, true);
      }
      if (res.status === 401 || res.status === 403) throw new ShopifyAuthError('Shopify từ chối access token');
      if ((res.status === 429 || (res.status >= 500 && !opts.once)) && attempt < maxAttempts) {
        const retryAfter = Number(res.headers.get('Retry-After'));
        await sleep(retryAfter > 0 ? retryAfter * 1000 : backoff(attempt));
        continue;
      }
      if (!res.ok) throw new ShopifyRequestError(`Shopify trả lỗi ${res.status}`, res.status >= 500);
      const body = (await res.json()) as {
        data?: T;
        errors?: GraphqlError[];
        extensions?: { cost?: { requestedQueryCost?: number; throttleStatus?: { currentlyAvailable: number; restoreRate: number } } };
      };
      const throttled = body.errors?.some((e) => e.extensions?.code === 'THROTTLED');
      if (throttled && attempt < maxAttempts) {
        const cost = body.extensions?.cost;
        const need = (cost?.requestedQueryCost ?? 100) - (cost?.throttleStatus?.currentlyAvailable ?? 0);
        const rate = cost?.throttleStatus?.restoreRate || 50;
        await sleep(Math.min(20000, Math.max(1000, (need / rate) * 1000 + 250)));
        continue;
      }
      return { data: body.data ?? null, errors: body.errors ?? [] };
    }
  }

  /** Lấy token mới rồi đọc thông tin store (kiểm tra cả Client ID/Secret). Chỉ đọc, không ghi gì lên Shopify. */
  async inspect(domain: string, clientId: string, clientSecret: string, now = new Date()): Promise<StoreInspection> {
    const token = await this.requestToken(domain, clientId, clientSecret);
    return { token, ...(await this.readStore(domain, token.accessToken, now)) };
  }

  /** Đọc thông tin store bằng access token có sẵn. */
  async readStore(domain: string, t: string, now = new Date()): Promise<Omit<StoreInspection, 'token'>> {

    const base = await this.graphql<{
      shop: { name: string; currencyCode: string; ianaTimezone: string };
      currentAppInstallation: { accessScopes: { handle: string }[] };
    }>(domain, t, '{ shop { name currencyCode ianaTimezone } currentAppInstallation { accessScopes { handle } } }');
    if (!base.data?.shop) {
      throw new ShopifyRequestError(base.errors[0]?.message ?? 'Không đọc được thông tin store');
    }
    const granted = base.data.currentAppInstallation.accessScopes.map((s) => s.handle);
    const has = (s: string) => granted.includes(s) || granted.includes(s.replace(/^read_/, 'write_'));
    const tz = base.data.shop.ianaTimezone;

    const optional = async <R>(enabled: boolean, run: () => Promise<R | null>): Promise<R | null> => {
      if (!enabled) return null;
      try {
        return await run();
      } catch (err) {
        if (err instanceof ShopifyAuthError) throw err;
        return null;
      }
    };

    const [productsCount, ordersToday, themeName] = await Promise.all([
      optional(has('read_products'), async () => {
        const r = await this.graphql<{ productsCount: { count: number } }>(domain, t, '{ productsCount { count } }');
        return r.data?.productsCount?.count ?? null;
      }),
      optional(has('read_orders'), async () => {
        const since = startOfDayInZone(now, tz).toISOString();
        const r = await this.graphql<{ ordersCount: { count: number } }>(
          domain,
          t,
          'query($q: String!) { ordersCount(query: $q) { count } }',
          { q: `created_at:>='${since}'` },
        );
        return r.data?.ordersCount?.count ?? null;
      }),
      optional(has('read_themes'), async () => {
        const r = await this.graphql<{ themes: { nodes: { name: string }[] } }>(
          domain,
          t,
          '{ themes(first: 1, roles: [MAIN]) { nodes { name } } }',
        );
        return r.data?.themes?.nodes[0]?.name ?? null;
      }),
    ]);

    return {
      shopName: base.data.shop.name,
      currency: base.data.shop.currencyCode,
      timezone: tz,
      grantedScopes: granted,
      missingScopes: computeMissingScopes(granted),
      productsCount,
      ordersToday,
      themeName,
    };
  }
}
