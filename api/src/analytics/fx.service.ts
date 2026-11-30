import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { addDays, fromDate, rateOn, toDate } from './analytics-math.js';

/** Lấy tỷ giá từ nguồn ngoài; tách ra để test thay bằng nguồn giả. */
@Injectable()
export class FxSource {
  /** Trả { ngày: usd cho 1 đơn vị } trong khoảng. Nguồn: ECB qua Frankfurter (chỉ gửi mã tiền và ngày). */
  async fetch(currency: string, from: string, to: string): Promise<Record<string, number>> {
    const res = await fetch(`https://api.frankfurter.dev/v1/${from}..${to}?from=${encodeURIComponent(currency)}&to=USD`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Frankfurter ${res.status}`);
    const body = (await res.json()) as { rates?: Record<string, { USD?: number }> };
    const out: Record<string, number> = {};
    for (const [day, r] of Object.entries(body.rates ?? {})) if (r.USD) out[day] = r.USD;
    return out;
  }
}

/**
 * Quy đổi về USD theo tỷ giá ngày, lưu trong bảng fx_rates (mỗi cặp ngày/tiền chỉ lấy một lần).
 * Tiền nguồn không có (VND…) thì trả null để màn hình báo "không quy đổi được" thay vì cộng sai.
 */
@Injectable()
export class FxService {
  private readonly logger = new Logger(FxService.name);
  /** Tiền ECB không có, khỏi hỏi lại trong phiên chạy. */
  private readonly unsupported = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly source: FxSource,
  ) {}

  /** Bảng tỷ giá (ngày → usd) đủ cho khoảng [from, to]; null nếu không có nguồn cho tiền này. */
  async rates(currency: string, from: string, to: string): Promise<Map<string, number> | null> {
    if (currency === 'USD') return new Map([[from, 1]]);
    if (this.unsupported.has(currency)) return null;
    const start = addDays(from, -7);
    const load = async () =>
      new Map((await this.prisma.fxRate.findMany({ where: { currency, day: { gte: toDate(start), lte: toDate(to) } } })).map((r) => [fromDate(r.day), r.usd]));
    let rates = await load();
    const missing = (day: string) => rateOn(rates, day) === null;
    if (missing(from) || missing(to) || rates.size === 0) {
      try {
        const fetched = await this.source.fetch(currency, start, to);
        if (!Object.keys(fetched).length) {
          this.unsupported.add(currency);
          return null;
        }
        await this.prisma.fxRate.createMany({ data: Object.entries(fetched).map(([day, usd]) => ({ day: toDate(day), currency, usd })), skipDuplicates: true });
        rates = await load();
      } catch (err) {
        this.logger.warn(`Không lấy được tỷ giá ${currency}: ${(err as Error).message}`);
        if (!rates.size) return null;
      }
    }
    return rates;
  }

  /** Hàm quy đổi tiền một ngày; USD giữ nguyên. */
  async converter(currency: string, from: string, to: string): Promise<((amount: number, day: string) => number | null) | null> {
    if (currency === 'USD') return (a) => a;
    const rates = await this.rates(currency, from, to);
    if (!rates) return null;
    return (amount, day) => {
      const r = rateOn(rates, day);
      return r === null ? null : amount * r;
    };
  }
}
