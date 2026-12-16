"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { HBars, Legend, SERIES_COLORS, StackedBars } from "@/components/charts";
import { DataTable } from "@/components/data-table";
import { api, ApiError } from "@/lib/api";
import { count, dm, money, moneyShort, pct, rangeOf, syncText, type Kpi } from "@/lib/analytics";
import { KpiCard, PeriodFilters, type FilterState } from "./filters";
import { BRAND } from "@/lib/brand";

interface Headline {
  totalSales: Kpi;
  orders: Kpi;
  aov: Kpi;
  sessions: Kpi;
  conversionRate: Kpi;
}

interface StoreRow {
  id: string;
  name: string;
  currency: string | null;
  displayCurrency: string | null;
  syncedAt: string | null;
  syncError: string | null;
  hasData: boolean;
  convertible: boolean;
  kpis: Headline | null;
  series: number[];
}

interface Overview {
  range: { from: string; to: string };
  compareRange: { from: string; to: string } | null;
  currency: string | null;
  days: string[];
  totals: Headline | null;
  stores: StoreRow[];
  topProducts: { title: string; storeId: string; storeName: string; sales: number; orders: number; units: number; listed: boolean; listingId: string | null }[];
  byTemplate: { name: string; sales: number }[];
  warnings: string[];
  lastSyncedAt: string | null;
}

export function AnalyticsOverview() {
  const [filters, setFilters] = useState<FilterState>({ period: "30", custom: rangeOf("30", { from: "", to: "" }), compare: "previous_period" });
  const [storeId, setStoreId] = useState("");
  const [currency, setCurrency] = useState<"usd" | "original">("usd");
  const [data, setData] = useState<Overview | null>(null);
  const [allStores, setAllStores] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [onlyListed, setOnlyListed] = useState(false);
  const [tick, setTick] = useState(0);

  const r = rangeOf(filters.period, filters.custom);
  const qs = new URLSearchParams({ from: r.from, to: r.to, compare: filters.compare, currency, ...(storeId ? { storeIds: storeId } : {}) }).toString();

  useEffect(() => {
    let cancelled = false;
    api<Overview>(`/analytics/overview?${qs}`)
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setError(null);
        if (!storeId) setAllStores(d.stores.map((s) => ({ id: s.id, name: s.name })));
      })
      .catch((err) => !cancelled && setError(err instanceof ApiError ? err.message : "Không tải được thống kê"));
    return () => {
      cancelled = true;
    };
  }, [qs, storeId, tick]);

  async function refresh() {
    setRefreshing(true);
    try {
      await api("/analytics/refresh", { body: {} });
      setTick((n) => n + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không làm mới được");
    } finally {
      setRefreshing(false);
    }
  }

  // Màu cố định theo vị trí store trong danh sách đầy đủ.
  const colorOf = (id: string) => SERIES_COLORS[Math.max(0, allStores.findIndex((s) => s.id === id)) % SERIES_COLORS.length]!;
  const cur = data?.currency ?? null;
  const t = data?.totals;
  const chartStores = (data?.stores ?? []).filter((s) => s.convertible && (data?.currency || data?.stores.length === 1));
  const totalSales = chartStores.reduce((n, s) => n + s.series.reduce((a, b) => a + b, 0), 0);
  const leader = [...chartStores].sort((a, b) => b.series.reduce((x, y) => x + y, 0) - a.series.reduce((x, y) => x + y, 0))[0];
  const products = (data?.topProducts ?? []).filter((p) => !onlyListed || p.listed).slice(0, 10);
  const tplMax = Math.max(...(data?.byTemplate ?? []).map((x) => x.sales), 0);
  const tplTotal = (data?.byTemplate ?? []).reduce((n, x) => n + x.sales, 0);
  const last = data?.lastSyncedAt ? new Date(data.lastSyncedAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }) : null;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Thống kê</h1>
          <p className="sub">
            {storeId ? allStores.find((s) => s.id === storeId)?.name : `Mọi store (${allStores.length})`}
            {last ? ` · cập nhật lúc ${last}` : ""}
            {currency === "usd" ? " · tiền quy đổi về USD theo tỷ giá ngày (ECB)" : " · tiền gốc của từng store"}
          </p>
        </div>
        <button type="button" className="btn" onClick={() => void refresh()} disabled={refreshing}>{refreshing ? "Đang kéo số…" : "Làm mới"}</button>
      </div>

      <PeriodFilters value={filters} onChange={setFilters} compareRange={data?.compareRange ?? null}>
        <label htmlFor="an-store" className="sr-only">Store</label>
        <select id="an-store" className="input" style={{ width: "auto" }} value={storeId} onChange={(e) => setStoreId(e.target.value)}>
          <option value="">Tất cả store ({allStores.length})</option>
          {allStores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <label htmlFor="an-cur" className="sr-only">Tiền tệ hiển thị</label>
        <select id="an-cur" className="input" style={{ width: "auto" }} value={currency} onChange={(e) => setCurrency(e.target.value as "usd" | "original")}>
          <option value="usd">USD (quy đổi)</option>
          <option value="original">Tiền gốc từng store</option>
        </select>
      </PeriodFilters>

      {error && <div role="alert" className="alert alert-danger">{error}</div>}
      {data?.warnings.map((w) => <div key={w} role="status" className="alert alert-warning">{w}</div>)}

      {!data ? (
        !error && <p className="muted">Đang tải…</p>
      ) : data.stores.length === 0 ? (
        <div className="card empty">
          <div className="title">Chưa có store nào</div>
          <p className="muted">Thêm store để xem doanh thu và traffic.</p>
          <Link href="/stores/new" className="btn btn-primary">Thêm store</Link>
        </div>
      ) : (
        <>
          <div className="kpi-grid" aria-label="Chỉ số chính">
            <KpiCard label="Doanh thu" value={t ? money(t.totalSales.value, cur) : "—"} change={t?.totalSales.change ?? null} />
            <KpiCard label="Đơn hàng" value={t ? count(t.orders.value) : "—"} change={t?.orders.change ?? null} />
            <KpiCard label="Giá trị đơn TB (AOV)" value={t ? money(t.aov.value, cur) : "—"} change={t?.aov.change ?? null} />
            <KpiCard label="Sessions" value={t ? count(t.sessions.value) : "—"} change={t?.sessions.change ?? null} />
            <KpiCard label="Tỷ lệ chuyển đổi" value={t ? pct(t.conversionRate.value, 2) : "—"} change={t?.conversionRate.change ?? null} />
          </div>

          <section className="card" aria-labelledby="an-stack">
            <div className="card-head">
              <div>
                <h2 id="an-stack">Doanh thu theo ngày, chia theo store</h2>
                <p>{chartStores.length ? `Tổng ${money(totalSales, cur ?? chartStores[0]?.displayCurrency ?? null)}${leader && chartStores.length > 1 && totalSales > 0 ? ` · ${leader.name} đóng góp ${pct(leader.series.reduce((a, b) => a + b, 0) / totalSales)}` : ""}` : "Chọn “USD (quy đổi)” để gộp các store khác tiền tệ"}</p>
              </div>
              <Legend items={chartStores.map((s) => ({ name: s.name, color: colorOf(s.id) }))} />
            </div>
            {chartStores.length > 0 && (
              <StackedBars
                label={`Biểu đồ cột chồng doanh thu theo ngày của ${chartStores.length} store`}
                labels={data.days.map(dm)}
                series={chartStores.map((s) => ({ name: s.name, color: colorOf(s.id), values: s.series }))}
                format={(n) => moneyShort(n, cur ?? chartStores[0]?.displayCurrency ?? null)}
              />
            )}
            <a href="#an-cmp" className="small" style={{ alignSelf: "flex-start" }}>Xem dạng bảng</a>
          </section>

          <section className="stack" id="an-cmp" aria-labelledby="an-cmp-h" style={{ gap: 12 }}>
            <h2 id="an-cmp-h">So sánh store</h2>
            <DataTable
              label="So sánh store"
              rows={data.stores}
              rowKey={(s) => s.id}
              columns={[
                {
                  key: "name",
                  header: "Store",
                  render: (s) => (
                    <div className="row" style={{ gap: 8, flexWrap: "nowrap" }}>
                      <span className="legend-swatch" style={{ background: colorOf(s.id), flex: "none" }} aria-hidden="true" />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600 }}>{s.name}</div>
                        <div className="xs muted">{s.currency}{currency === "usd" && s.currency !== "USD" ? (s.convertible ? " → USD" : " · không quy đổi được") : ""}</div>
                      </div>
                    </div>
                  ),
                },
                { key: "sales", header: "Doanh thu", width: 110, render: (s) => <strong>{money(s.kpis?.totalSales.value, s.displayCurrency)}</strong> },
                {
                  key: "delta",
                  header: "So kỳ trước",
                  width: 100,
                  render: (s) => {
                    const c = s.kpis?.totalSales.change ?? null;
                    return <span className={`kpi-delta ${c === null ? "" : c >= 0 ? "up" : "down"}`}>{c === null ? "—" : `${c >= 0 ? "▲" : "▼"} ${Math.abs(c * 100).toFixed(1)}%`}</span>;
                  },
                },
                { key: "orders", header: "Đơn", width: 60, render: (s) => count(s.kpis?.orders.value) },
                { key: "aov", header: "AOV", width: 90, render: (s) => money(s.kpis?.aov.value, s.displayCurrency) },
                { key: "sessions", header: "Sessions", width: 80, render: (s) => count(s.kpis?.sessions.value) },
                { key: "cr", header: "Chuyển đổi", width: 90, render: (s) => pct(s.kpis?.conversionRate.value, 2) },
                {
                  key: "sync",
                  header: "Đồng bộ",
                  width: 110,
                  render: (s) => {
                    const x = syncText(s.syncedAt, s.syncError);
                    return <span className="small" style={x.bad ? { color: "var(--danger)" } : undefined} title={x.text}>{x.text}</span>;
                  },
                },
                { key: "go", header: "Chi tiết", width: 90, actions: true, render: (s) => <Link href={`/analytics/${s.id}?period=${filters.period}&compare=${filters.compare}`} className="btn btn-sm">Chi tiết</Link> },
              ]}
            />
          </section>

          <div className="an-grid-2">
            <section className="stack" aria-labelledby="an-top" style={{ gap: 12 }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <h2 id="an-top">Sản phẩm bán chạy</h2>
                <label className="check small"><input type="checkbox" checked={onlyListed} onChange={(e) => setOnlyListed(e.target.checked)} /> Chỉ sản phẩm đăng từ {BRAND}</label>
              </div>
              <DataTable
                label="Sản phẩm bán chạy"
                rows={products}
                rowKey={(p) => `${p.storeId}|${p.title}`}
                empty="Chưa có đơn trong kỳ"
                columns={[
                  {
                    key: "title",
                    header: "Sản phẩm",
                    render: (p) => (
                      <div className="row" style={{ gap: 8, flexWrap: "nowrap" }}>
                        {p.listingId ? <Link href={`/publish/${p.listingId}`} title={p.title} style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{p.title}</Link> : <span title={p.title} style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{p.title}</span>}
                        {p.listed && <span className="chip chip-info" style={{ height: 20, fontSize: 11, flex: "none" }}>{BRAND}</span>}
                      </div>
                    ),
                  },
                  { key: "store", header: "Store", width: 110, muted: true, render: (p) => p.storeName },
                  { key: "orders", header: "Đơn", width: 70, render: (p) => count(p.orders) },
                  { key: "sales", header: "Doanh thu", width: 120, render: (p) => <strong>{money(p.sales, cur)}</strong> },
                ]}
              />
            </section>
            <section className="card" aria-labelledby="an-tpl" style={{ gap: 14 }}>
              <h2 id="an-tpl">Doanh thu theo template</h2>
              {tplMax > 0 ? (
                <HBars rows={data.byTemplate.map((x) => ({ key: x.name, label: x.name, value: x.sales, share: tplTotal ? x.sales / tplTotal : null, muted: x.name === `Không đăng từ ${BRAND}` }))} format={(n) => money(n, cur)} />
              ) : (
                <p className="small muted">Chưa có đơn trong kỳ</p>
              )}
              <p className="xs muted">Chỉ tính sản phẩm có trong lịch sử đăng của {BRAND}; phần còn lại gom vào “Không đăng từ {BRAND}”.</p>
            </section>
          </div>
        </>
      )}
    </>
  );
}
