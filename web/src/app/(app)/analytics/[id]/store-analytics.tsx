"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { HBars, Legend, LineCompare, PREV_COLOR, SERIES_COLORS } from "@/components/charts";
import { DataTable } from "@/components/data-table";
import { api, ApiError } from "@/lib/api";
import { count, dm, money, moneyShort, pct, pctAxis, rangeOf, rangeText, syncText, type CompareMode, type Kpi } from "@/lib/analytics";
import { KpiCard, PeriodFilters, type FilterState } from "../filters";
import { BRAND } from "@/lib/brand";

interface Group {
  key: string;
  label: string;
  sales: number;
  orders: number;
  units: number;
  sessions: number;
  completed: number;
  share: number | null;
}

interface Point {
  day: string;
  totalSales: number;
  orders: number;
  aov: number | null;
  sessions: number;
  conversionRate: number | null;
}

interface StoreData {
  store: { id: string; name: string; domain: string; currency: string | null; timezone: string | null; syncedAt: string | null; syncError: string | null; shopifyAnalyticsUrl: string };
  range: { from: string; to: string };
  compareRange: { from: string; to: string } | null;
  kpis: Record<"totalSales" | "grossSales" | "orders" | "ordersFulfilled" | "aov" | "sessions" | "conversionRate" | "returningShare", Kpi>;
  breakdown: { key: string; label: string; cur: number; prev: number | null; change: number | null }[];
  series: Point[];
  previousSeries: Point[];
  funnel: { key: string; label: string; count: number; share: number | null }[];
  channels: Group[];
  products: Group[];
  devices: Group[];
  countries: Group[];
  sources: Group[];
  landingPages: { path: string; sessions: number; conversionRate: number | null }[];
  customers: Group[];
  listedProducts: { listingId: string; title: string; templateName: string; landingSessions: number; orders: number; units: number; sales: number; conversionRate: number | null }[];
  notes: string[];
}

const DEVICE: Record<string, string> = { desktop: "Máy tính", mobile: "Điện thoại", tablet: "Máy tính bảng", unknown: "Không rõ" };
const SOURCE: Record<string, string> = { direct: "Truy cập trực tiếp", search: "Tìm kiếm", social: "Mạng xã hội", email: "Email", unknown: "Không rõ" };

export function StoreAnalytics() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const params = useSearchParams();
  const initialPeriod = params.get("period") ?? "30";
  const [filters, setFilters] = useState<FilterState>({ period: initialPeriod, custom: rangeOf(initialPeriod === "custom" ? "30" : initialPeriod, { from: "", to: "" }), compare: (params.get("compare") as CompareMode) ?? "previous_period" });
  const [granularity, setGranularity] = useState<"day" | "week">("day");
  const [data, setData] = useState<StoreData | null>(null);
  const [stores, setStores] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [tick, setTick] = useState(0);

  const r = rangeOf(filters.period, filters.custom);
  const qs = new URLSearchParams({ from: r.from, to: r.to, compare: filters.compare, granularity }).toString();

  useEffect(() => {
    api<{ stores: { id: string; name: string }[] }>("/stores").then((x) => setStores(x.stores)).catch(() => undefined);
  }, []);

  useEffect(() => {
    let cancelled = false;
    api<StoreData>(`/analytics/stores/${id}?${qs}`)
      .then((d) => !cancelled && (setData(d), setError(null)))
      .catch((err) => !cancelled && setError(err instanceof ApiError ? err.message : "Không tải được thống kê store"));
    return () => {
      cancelled = true;
    };
  }, [id, qs, tick]);

  async function refresh() {
    setRefreshing(true);
    try {
      await api(`/analytics/refresh?storeId=${id}`, { body: {} });
      setTick((n) => n + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không làm mới được");
    } finally {
      setRefreshing(false);
    }
  }

  if (error && !data) return <div role="alert" className="alert alert-danger">{error}</div>;
  if (!data) return <p className="muted">Đang tải…</p>;

  const cur = data.store.currency;
  const k = data.kpis;
  const prevShown = (fmt: (n: number | null) => string, x: Kpi) => (data.compareRange ? fmt(x.prev) : undefined);
  const labels = data.series.map((p) => dm(p.day));
  const prevLabels = data.previousSeries.map((p) => dm(p.day));
  const hasPrev = !!data.compareRange;
  const sync = syncText(data.store.syncedAt, data.store.syncError);
  const sumSessions = (gs: Group[]) => gs.reduce((n, g) => n + g.sessions, 0);
  const custTotal = data.customers.reduce((n, c) => n + c.orders, 0);

  return (
    <>
      <div className="stack" style={{ gap: 8 }}>
        <Link href="/analytics" className="small">← Thống kê</Link>
        <div className="page-head">
          <div>
            <h1>{data.store.name}</h1>
            <p className="sub">
              {data.store.domain} · {cur} · {data.store.timezone} · <span style={sync.bad ? { color: "var(--danger)" } : undefined}>Đồng bộ {sync.text.toLowerCase()}</span>
            </p>
          </div>
          <div className="row">
            <label htmlFor="an-switch" className="sr-only">Đổi store</label>
            <select id="an-switch" className="input" style={{ width: "auto" }} value={id} onChange={(e) => router.push(`/analytics/${e.target.value}?period=${filters.period}&compare=${filters.compare}`)}>
              {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <button type="button" className="btn" onClick={() => void refresh()} disabled={refreshing}>{refreshing ? "Đang kéo số…" : "Làm mới"}</button>
            <a href={data.store.shopifyAnalyticsUrl} target="_blank" rel="noreferrer" className="btn">Mở trong Shopify ↗</a>
          </div>
        </div>
      </div>

      <PeriodFilters value={filters} onChange={setFilters} compareRange={data.compareRange}>
        <label htmlFor="an-gran" className="sr-only">Gom theo</label>
        <select id="an-gran" className="input" style={{ width: "auto" }} value={granularity} onChange={(e) => setGranularity(e.target.value as "day" | "week")}>
          <option value="day">Theo ngày</option>
          <option value="week">Theo tuần</option>
        </select>
        <a className="btn" href={`/api/analytics/stores/${id}/export.csv?${qs}`} download style={{ marginLeft: "auto" }}>Xuất CSV</a>
      </PeriodFilters>

      {error && <div role="alert" className="alert alert-danger">{error}</div>}
      {data.notes.map((n) => <div key={n} role="status" className="alert alert-warning">{n}</div>)}

      <div className="kpi-grid kpi-8" aria-label="Chỉ số chính">
        <KpiCard label="Tổng doanh thu" value={money(k.totalSales.value, cur)} change={k.totalSales.change} prev={prevShown((n) => money(n, cur), k.totalSales)} />
        <KpiCard label="Doanh thu gộp" value={money(k.grossSales.value, cur)} change={k.grossSales.change} prev={prevShown((n) => money(n, cur), k.grossSales)} />
        <KpiCard label="Đơn hàng" value={count(k.orders.value)} change={k.orders.change} prev={prevShown(count, k.orders)} />
        <KpiCard label="Đơn đã giao vận chuyển" value={count(k.ordersFulfilled.value)} change={k.ordersFulfilled.change} prev={prevShown(count, k.ordersFulfilled)} />
        <KpiCard label="Giá trị đơn TB" value={money(k.aov.value, cur)} change={k.aov.change} prev={prevShown((n) => money(n, cur), k.aov)} />
        <KpiCard label="Sessions" value={count(k.sessions.value)} change={k.sessions.change} prev={prevShown(count, k.sessions)} />
        <KpiCard label="Tỷ lệ chuyển đổi" value={pct(k.conversionRate.value, 2)} change={k.conversionRate.change} prev={prevShown((n) => pct(n, 2), k.conversionRate)} />
        <KpiCard label="Đơn từ khách quay lại" value={pct(k.returningShare.value)} change={k.returningShare.change} prev={prevShown((n) => pct(n), k.returningShare)} />
      </div>

      <div className="an-grid-2 even">
        <section className="card" aria-labelledby="an-sales">
          <div className="card-head">
            <div>
              <h2 id="an-sales">Doanh thu theo thời gian</h2>
              <p>{money(k.totalSales.value, cur)}{hasPrev ? ` · kỳ trước ${money(k.totalSales.prev, cur)}` : ""}</p>
            </div>
            <Legend items={[{ name: rangeText(data.range), color: SERIES_COLORS[0]! }, ...(hasPrev ? [{ name: rangeText(data.compareRange), color: PREV_COLOR, dashed: true }] : [])]} />
          </div>
          <LineCompare label="Doanh thu theo thời gian, so với kỳ trước" labels={labels} prevLabels={prevLabels} current={data.series.map((p) => p.totalSales)} previous={hasPrev ? data.previousSeries.map((p) => p.totalSales) : undefined} format={(n) => moneyShort(n, cur)} emptyMax={10} />
        </section>
        <section className="stack" aria-labelledby="an-bd" style={{ gap: 12 }}>
          <h2 id="an-bd">Phân rã doanh thu</h2>
          <DataTable
            label="Phân rã doanh thu"
            rows={data.breakdown}
            rowKey={(b) => b.key}
            columns={[
              { key: "label", header: "Mục", render: (b) => (b.key === "totalSales" ? <strong>{b.label}</strong> : b.label) },
              { key: "cur", header: "Kỳ này", width: 95, render: (b) => money(b.cur, cur) },
              ...(hasPrev
                ? [
                    { key: "prev", header: "Kỳ trước", width: 95, muted: true, render: (b: StoreData["breakdown"][number]) => money(b.prev, cur) },
                    {
                      key: "chg",
                      header: "Đổi",
                      width: 70,
                      render: (b: StoreData["breakdown"][number]) => {
                        const bad = b.key === "returns" || b.key === "discounts";
                        const c = b.change;
                        return <span className={`kpi-delta ${c === null || Math.abs(c) < 0.0005 ? "" : (c > 0) !== bad ? "up" : "down"}`}>{c === null ? "—" : `${(c * 100).toFixed(1)}%`}</span>;
                      },
                    },
                  ]
                : []),
            ]}
          />
          <p className="xs muted">Tổng doanh thu = Doanh thu thuần + Phí vận chuyển + Thuế (theo cách tính của Shopify).</p>
        </section>
      </div>

      <div className="an-grid-3">
        <section className="card" aria-labelledby="an-ch">
          <h2 id="an-ch">Doanh thu theo kênh bán</h2>
          <HBars rows={data.channels.map((c) => ({ key: c.key, label: c.label, value: c.sales, share: c.share }))} format={(n) => money(n, cur)} />
        </section>
        <section className="card" aria-labelledby="an-aov">
          <div className="card-head">
            <h2 id="an-aov">Giá trị đơn trung bình</h2>
            <span className="small"><strong>{money(k.aov.value, cur)}</strong></span>
          </div>
          <LineCompare label="Giá trị đơn trung bình theo thời gian" labels={labels} current={data.series.map((p) => p.aov)} format={(n) => moneyShort(n, cur)} emptyMax={10} />
        </section>
        <section className="card" aria-labelledby="an-pr">
          <h2 id="an-pr">Doanh thu theo sản phẩm</h2>
          <HBars rows={data.products.map((p) => ({ key: p.key, label: p.label, value: p.sales, share: p.share, muted: p.key === "__other" }))} format={(n) => money(n, cur)} />
        </section>
      </div>

      <div className="an-grid-3">
        <section className="card" aria-labelledby="an-ses">
          <div className="card-head">
            <h2 id="an-ses">Sessions theo thời gian</h2>
            <span className="small"><strong>{count(k.sessions.value)}</strong></span>
          </div>
          <LineCompare label="Sessions theo thời gian" labels={labels} prevLabels={prevLabels} current={data.series.map((p) => p.sessions)} previous={hasPrev ? data.previousSeries.map((p) => p.sessions) : undefined} format={(n) => count(n)} />
        </section>
        <section className="card" aria-labelledby="an-cr">
          <div className="card-head">
            <h2 id="an-cr">Tỷ lệ chuyển đổi theo thời gian</h2>
            <span className="small"><strong>{pct(k.conversionRate.value, 2)}</strong></span>
          </div>
          <LineCompare label="Tỷ lệ chuyển đổi theo thời gian" labels={labels} prevLabels={prevLabels} current={data.series.map((p) => p.conversionRate)} previous={hasPrev ? data.previousSeries.map((p) => p.conversionRate) : undefined} format={pctAxis} emptyMax={0.01} />
        </section>
        <section className="card" aria-labelledby="an-fn">
          <h2 id="an-fn">Phễu chuyển đổi</h2>
          <ol className="funnel">
            {data.funnel.map((f, i) => (
              <li key={f.key}>
                <div className="hbar-head"><span>{f.label}</span><span><b>{count(f.count)}</b> <span className="muted">· {pct(f.share)}</span></span></div>
                <div className="hbar-track"><div className="hbar-fill" style={{ width: `${(f.share ?? 0) * 100}%`, background: SERIES_COLORS[0] }} /></div>
                {i > 0 && <span className="xs muted">{data.funnel[i - 1]!.count ? `${pct(f.count / data.funnel[i - 1]!.count)} từ bước trước` : "—"}</span>}
              </li>
            ))}
          </ol>
        </section>
      </div>

      <div className="an-grid-3">
        {[
          { id: "dev", title: "Sessions theo thiết bị", rows: data.devices, map: DEVICE },
          { id: "cty", title: "Sessions theo quốc gia", rows: data.countries, map: {} as Record<string, string> },
          { id: "src", title: "Sessions theo nguồn truy cập", rows: data.sources, map: SOURCE },
        ].map((c) => (
          <section key={c.id} className="card" aria-labelledby={`an-${c.id}`}>
            <h2 id={`an-${c.id}`}>{c.title}</h2>
            <HBars rows={c.rows.map((g) => ({ key: g.key, label: c.map[g.key] ?? g.label ?? g.key, value: g.sessions, share: sumSessions(c.rows) ? g.sessions / sumSessions(c.rows) : null, muted: g.key === "__other" }))} format={count} />
          </section>
        ))}
      </div>

      <div className="an-grid-2">
        <section className="stack" aria-labelledby="an-lp" style={{ gap: 12 }}>
          <h2 id="an-lp">Trang đích hàng đầu</h2>
          <DataTable
            label="Trang đích hàng đầu"
            rows={data.landingPages}
            rowKey={(l) => l.path}
            empty="Chưa có sessions trong kỳ"
            columns={[
              { key: "path", header: "Trang", render: (l) => <span className="mono" title={l.path}>{l.path}</span> },
              { key: "ses", header: "Sessions", width: 100, render: (l) => count(l.sessions) },
              { key: "cr", header: "Chuyển đổi", width: 110, render: (l) => pct(l.conversionRate, 2) },
            ]}
          />
        </section>
        <section className="card" aria-labelledby="an-cust">
          <h2 id="an-cust">Khách mới và khách quay lại</h2>
          <HBars rows={data.customers.map((c) => ({ key: c.key, label: c.label, value: c.orders, share: custTotal ? c.orders / custTotal : null }))} format={(n) => `${count(n)} đơn`} empty="Chưa có đơn trong kỳ" />
          <p className="xs muted">Tính theo số đơn: đơn của khách đã từng mua trước đó là khách quay lại.</p>
        </section>
      </div>

      <section className="stack" aria-labelledby="an-listed" style={{ gap: 12 }}>
        <div>
          <h2 id="an-listed">Sản phẩm đăng từ {BRAND}</h2>
          <p className="small muted">Sessions = lượt vào thẳng trang sản phẩm (trang đích). Shopify chưa cung cấp lượt xem/thêm giỏ theo từng sản phẩm qua API; chuyển đổi = đơn / sessions trang đích, dưới 1% tô đỏ.</p>
        </div>
        <DataTable
          label={`Sản phẩm đăng từ ${BRAND}`}
          rows={data.listedProducts}
          rowKey={(p) => p.listingId}
          empty={`Chưa có sản phẩm nào đăng từ ${BRAND} lên store này`}
          columns={[
            {
              key: "title",
              header: "Sản phẩm",
              render: (p) => (
                <>
                  <Link href={`/publish/${p.listingId}`} title={p.title} style={{ fontWeight: 600 }}>{p.title}</Link>
                  <div className="xs muted">{p.templateName}</div>
                </>
              ),
            },
            { key: "ses", header: "Sessions trang", width: 120, render: (p) => count(p.landingSessions) },
            { key: "orders", header: "Đơn", width: 70, render: (p) => count(p.orders) },
            { key: "units", header: "Số lượng", width: 90, render: (p) => count(p.units) },
            { key: "sales", header: "Doanh thu", width: 120, render: (p) => <strong>{money(p.sales, cur)}</strong> },
            { key: "cr", header: "Chuyển đổi", width: 110, render: (p) => <span className={p.conversionRate !== null && p.landingSessions > 0 && p.conversionRate < 0.01 ? "cr-bad" : undefined}>{pct(p.conversionRate, 2)}</span> },
          ]}
        />
      </section>
    </>
  );
}
