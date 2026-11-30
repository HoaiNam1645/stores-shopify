import { addDays } from '../src/analytics/analytics-math.js';
import type { QlRow } from '../src/analytics/shopifyql.js';

/**
 * ShopifyQL giả: số theo ngày có quy luật để test kiểm được tổng.
 * Mỗi ngày: total_sales = salesPerDay, orders = 2, sessions = 100, thêm giỏ 10, checkout 5, hoàn tất 2.
 */
export class FakeShopifyQl {
  queries: { domain: string; q: string }[] = [];
  salesPerDay = new Map<string, number>();
  /** product_id (số) bán mỗi ngày, cho chiều "product". */
  productIds = new Map<string, string>();

  reset() {
    this.queries = [];
    this.salesPerDay.clear();
    this.productIds.clear();
  }

  async run(domain: string, _token: string, q: string): Promise<QlRow[]> {
    this.queries.push({ domain, q });
    const m = /SINCE (\d{4}-\d{2}-\d{2}) UNTIL (\d{4}-\d{2}-\d{2})/.exec(q)!;
    const days: string[] = [];
    for (let d = m[1]!; d <= m[2]!; d = addDays(d, 1)) days.push(d);
    const sales = this.salesPerDay.get(domain) ?? 100;
    const s = (n: number) => String(n);
    if (q.startsWith('FROM sales SHOW total_sales, orders, gross_sales')) {
      return days.map((day) => ({ day, total_sales: s(sales), orders: '2', gross_sales: s(sales + 10), discounts: '-10', sales_reversals: '0', net_sales: s(sales), shipping_charges: '0', taxes: '0' }));
    }
    if (q.startsWith('FROM sessions SHOW sessions, sessions_with_cart_additions')) {
      return days.map((day) => ({ day, sessions: '100', sessions_with_cart_additions: '10', sessions_that_reached_checkout: '5', sessions_that_completed_checkout: '2' }));
    }
    if (q.startsWith('FROM fulfillments')) return days.map((day) => ({ day, orders_fulfilled: '1' }));
    if (q.includes('GROUP BY product_id')) {
      const pid = this.productIds.get(domain);
      return days.flatMap((day) => [
        { day, product_id: pid ?? '111', product_title: 'Sản phẩm Macor', total_sales: s(sales * 0.6), orders: '1', net_items_sold: '1' },
        { day, product_id: '999', product_title: 'Sản phẩm khác', total_sales: s(sales * 0.4), orders: '1', net_items_sold: '2' },
      ]);
    }
    if (q.includes('GROUP BY new_or_returning_customer')) {
      return days.flatMap((day) => [
        { day, new_or_returning_customer: 'New', total_sales: s(sales / 2), orders: '1' },
        { day, new_or_returning_customer: 'Returning', total_sales: s(sales / 2), orders: '1' },
      ]);
    }
    if (q.includes('GROUP BY sales_channel')) return days.map((day) => ({ day, sales_channel: 'Online Store', total_sales: s(sales), orders: '2' }));
    if (q.includes('GROUP BY session_device_type')) return days.flatMap((day) => [{ day, session_device_type: 'desktop', sessions: '70', sessions_that_completed_checkout: '1' }, { day, session_device_type: 'mobile', sessions: '30', sessions_that_completed_checkout: '1' }]);
    if (q.includes('GROUP BY session_country')) return days.map((day) => ({ day, session_country: 'Vietnam', sessions: '100', sessions_that_completed_checkout: '2' }));
    if (q.includes('GROUP BY referrer_source')) return days.map((day) => ({ day, referrer_source: 'direct', sessions: '100', sessions_that_completed_checkout: '2' }));
    if (q.includes('GROUP BY landing_page_path')) {
      return days.flatMap((day) => [{ day, landing_page_path: '/', sessions: '80', sessions_that_completed_checkout: '1' }, { day, landing_page_path: '/products/ao-thun-gia-dinh', sessions: '20', sessions_that_completed_checkout: '1' }]);
    }
    throw new Error(`FakeShopifyQl: chưa hỗ trợ ${q}`);
  }
}

/** Tỷ giá giả: EUR = 1.1 USD mọi ngày làm việc; VND không có. */
export class FakeFxSource {
  calls = 0;
  async fetch(currency: string, from: string, to: string): Promise<Record<string, number>> {
    this.calls++;
    if (currency !== 'EUR') return {};
    const out: Record<string, number> = {};
    for (let d = from; d <= to; d = addDays(d, 1)) out[d] = 1.1;
    return out;
  }
}
