import { Injectable } from '@nestjs/common';
import { ShopifyClient, ShopifyRequestError } from '../stores/shopify.client.js';

export type QlRow = Record<string, string | null>;

/** Lỗi cú pháp / trường không tồn tại trong ShopifyQL. */
export class ShopifyQlError extends Error {}

/**
 * Chạy ShopifyQL qua Admin GraphQL (shopifyqlQuery, cần scope read_reports).
 * Tên trường đã kiểm trên store thật (API 2026-10): sales_reversals thay cho returns (đã bỏ),
 * orders_fulfilled nằm ở FROM fulfillments, GROUP BY <chiều> TIMESERIES day dùng được.
 */
@Injectable()
export class ShopifyQl {
  constructor(private readonly client: ShopifyClient) {}

  async run(domain: string, token: string, query: string): Promise<QlRow[]> {
    const r = await this.client.graphql<{ shopifyqlQuery: { parseErrors: string[]; tableData: { rows: QlRow[] } | null } }>(
      domain,
      token,
      'query($q: String!) { shopifyqlQuery(query: $q) { parseErrors tableData { rows } } }',
      { q: query },
    );
    if (r.errors.length) {
      const msg = r.errors.map((e) => e.message).join('; ');
      if (/access|scope|permission|denied/i.test(msg)) throw new ShopifyRequestError('Thiếu quyền read_reports để đọc thống kê');
      throw new ShopifyRequestError(msg);
    }
    const res = r.data?.shopifyqlQuery;
    if (!res) throw new ShopifyRequestError('Shopify không trả dữ liệu thống kê');
    if (res.parseErrors.length) throw new ShopifyQlError(res.parseErrors.join('; '));
    return res.tableData?.rows ?? [];
  }
}

export const num = (v: string | null | undefined): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
