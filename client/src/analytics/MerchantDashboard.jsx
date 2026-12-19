import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useApi } from "../platform/useApi.js";
import { DemoBadge, ErrorState, PageHeader, SelectInput, SkeletonRows } from "../platform/ui/index.jsx";
import { Notice } from "../mirror/ui.jsx";
import { useStores, idOf } from "../merchant/common.jsx";
import { AXIS, COLORS, ChartTableCard, ChartTooltip, DaysSelect, GRID, NO_ANIMATION, StatCard } from "./kit.jsx";
import { fetchMerchant } from "./analyticsApi.js";
import { describeConversion, fmtInt, shortDate } from "./format.js";

const TREND_METRICS = [
  { key: "views", label: "Views", color: COLORS[2] },
  { key: "tryOns", label: "Try-ons", color: COLORS[0] },
  { key: "shortlists", label: "Shortlists", color: COLORS[3] },
  { key: "reservations", label: "Reservations", color: COLORS[4] },
];

const rankColumns = (countHeader) => [
  { key: "name", header: "Product" },
  { key: "count", header: countHeader, align: "right" },
];

function RankChart({ rows, name, color }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 12, left: 8, bottom: 0 }}>
        <CartesianGrid stroke={GRID} horizontal={false} />
        <XAxis type="number" allowDecimals={false} {...AXIS} />
        <YAxis type="category" dataKey="name" width={110} {...AXIS} />
        <Tooltip content={<ChartTooltip />} />
        <Bar dataKey="count" name={name} fill={color} radius={[0, 4, 4, 0]} {...NO_ANIMATION} />
      </BarChart>
    </ResponsiveContainer>
  );
}

function ConversionCard({ title, conv, basis }) {
  const t = describeConversion(conv);
  return (
    <div className="glass rounded-2xl p-4">
      <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500">{title}</h3>
      <p className="mt-2 font-display text-2xl font-bold tabular-nums text-white">{t.counts}</p>
      <p className={`mt-1 text-sm font-semibold ${t.insufficient ? "text-amber-200" : "text-emerald-300"}`}>{t.ratio}</p>
      <p className="mt-2 text-xs leading-relaxed text-zinc-500">{basis}</p>
    </div>
  );
}

export default function MerchantDashboard() {
  const [days, setDays] = useState(30);
  const [storeId, setStoreId] = useState("");
  const [metric, setMetric] = useState("views");
  const stores = useStores();
  const q = useApi((signal) => fetchMerchant(days, storeId || undefined, signal), [days, storeId]);
  const d = q.data;
  const trendMetric = TREND_METRICS.find((m) => m.key === metric) || TREND_METRICS[0];
  const trendRows = useMemo(() => (d ? d.trends.metrics[metric] : []), [d, metric]);
  const anyTrend = trendRows.some((r) => r.count > 0);

  const conv = d?.conversions;
  const branchRows = useMemo(
    () =>
      (d?.branches || []).map((b) => ({
        ...b,
        collectedText: describeConversion(b.collectedRatio).ratio,
      })),
    [d],
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Merchant"
        title="Analytics"
        description="Counts come only from events and records Styllo has stored for your business. Views, try-ons, reservations and collected pickups are different things and are never added together."
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <DaysSelect value={days} onChange={setDays} />
            <div className="flex items-center gap-2">
              <label htmlFor="an-store" className="text-xs font-semibold text-zinc-400">
                Store
              </label>
              <SelectInput id="an-store" value={storeId} onChange={(e) => setStoreId(e.target.value)}>
                <option value="">All stores</option>
                {stores.stores.map((s) => (
                  <option key={idOf(s)} value={idOf(s)}>
                    {s.name}
                  </option>
                ))}
              </SelectInput>
            </div>
          </div>
        }
      />

      {q.loading && !d && <SkeletonRows rows={6} label="Loading analytics" />}
      {q.error && <ErrorState error={q.error} onRetry={q.reload} title="Couldn't load analytics" />}

      {d && (
        <>
          {d.includesDemoData && (
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <DemoBadge /> Some products or reservations in these numbers are demo records.
            </div>
          )}
          {d.notes?.map((n) => (
            <Notice key={n} tone="warning">{n}</Notice>
          ))}
          {d.empty && (
            <Notice tone="info" role="status">
              <strong className="font-semibold text-white">No activity recorded in this period.</strong>
              <ul className="mt-1 list-disc pl-5">
                {d.missing.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </Notice>
          )}

          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <StatCard label="Views" value={fmtInt(d.totals.views)} hint="Times a shopper opened one of your product pages." />
            <StatCard label="Try-ons" value={fmtInt(d.totals.tryOns)} hint="Times a shopper started a mirror preview of a product." />
            <StatCard label="Shortlists" value={fmtInt(d.totals.shortlists)} hint="Times a shopper saved a product." />
            <StatCard label="Reservations" value={fmtInt(d.totals.reservations)} hint="Holds placed for in-store pickup. Not sales." />
            <StatCard label="Collected" value={fmtInt(d.totals.collected)} hint="Reservations you marked collected after a verified in-store pickup." />
          </dl>

          <section aria-labelledby="conv-h" className="flex flex-col gap-3">
            <h2 id="conv-h" className="font-display text-lg font-semibold text-white">
              Conversion
            </h2>
            <div className="grid gap-3 md:grid-cols-2">
              <ConversionCard title="Try-on to reservation" conv={conv.trialToReservation} basis={conv.trialToReservation.basis} />
              <ConversionCard title="Reservation to collected" conv={conv.reservationToCollected} basis={conv.reservationToCollected.basis} />
            </div>
            <p className="text-xs text-zinc-500">Ratios appear only when the denominator has at least {conv.minEvents} events; counts are always shown.</p>
          </section>

          <div className="grid gap-6 xl:grid-cols-2">
            <ChartTableCard
              title="Most viewed products"
              description="Product page views in the period."
              chart={<RankChart rows={d.topViewed} name="Views" color={COLORS[2]} />}
              columns={rankColumns("Views")}
              rows={d.topViewed}
              csvName="styllo-most-viewed.csv"
              emptyText="No product views have been recorded in this period."
            />
            <ChartTableCard
              title="Most tried-on products"
              description="Mirror previews started, not purchases."
              chart={<RankChart rows={d.topTriedOn} name="Try-ons" color={COLORS[0]} />}
              columns={rankColumns("Try-ons")}
              rows={d.topTriedOn}
              csvName="styllo-most-tried-on.csv"
              emptyText="No try-ons have been recorded in this period."
            />
            <ChartTableCard
              title="Most shortlisted products"
              description="Products shoppers saved to a shortlist."
              chart={<RankChart rows={d.topShortlisted} name="Shortlists" color={COLORS[3]} />}
              columns={rankColumns("Shortlists")}
              rows={d.topShortlisted}
              csvName="styllo-most-shortlisted.csv"
              emptyText="No shortlists have been recorded in this period."
            />
            <ChartTableCard
              title="Reservations by status"
              description="Reservations created in the period, by their current status. Only collected means a verified in-store pickup."
              columns={[{ key: "status", header: "Status" }, { key: "count", header: "Reservations", align: "right" }]}
              rows={Object.entries(d.reservationsByStatus).map(([status, count]) => ({ status, count }))}
              csvName="styllo-reservations-by-status.csv"
              emptyText="No reservations were created in this period."
            />
          </div>

          <ChartTableCard
            title="Demand trend"
            description={`${d.trends.basis} Days are ${d.trends.timezone}.`}
            chart={
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={trendRows} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis dataKey="date" tickFormatter={shortDate} {...AXIS} minTickGap={24} />
                  <YAxis allowDecimals={false} {...AXIS} />
                  <Tooltip content={<ChartTooltip />} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="count" name={`${trendMetric.label} per day`} fill={trendMetric.color} fillOpacity={0.45} {...NO_ANIMATION} />
                  <Line type="monotone" dataKey="ma7" name="7-day average" stroke="#f4f4f5" dot={false} strokeWidth={2} connectNulls={false} {...NO_ANIMATION} />
                  <Line type="monotone" dataKey="ma30" name="30-day average" stroke={COLORS[1]} dot={false} strokeWidth={2} strokeDasharray="5 3" connectNulls={false} {...NO_ANIMATION} />
                </ComposedChart>
              </ResponsiveContainer>
            }
            chartLabel={`${trendMetric.label} per day with 7-day and 30-day averages. The same numbers are in the table below.`}
            columns={[
              { key: "date", header: "Date (UTC)" },
              { key: "count", header: `${trendMetric.label}`, align: "right" },
              { key: "ma7", header: "7-day avg", align: "right", render: (r) => (r.ma7 ?? "—") },
              { key: "ma30", header: "30-day avg", align: "right", render: (r) => (r.ma30 ?? "—") },
            ]}
            rows={anyTrend ? trendRows : []}
            csvName={`styllo-demand-${metric}.csv`}
            emptyText={`No ${trendMetric.label.toLowerCase()} were recorded in this period.`}
            collapsible
          >
            <div role="group" aria-label="Trend metric" className="flex flex-wrap gap-2">
              {TREND_METRICS.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  aria-pressed={metric === m.key}
                  onClick={() => setMetric(m.key)}
                  className={`min-h-11 rounded-xl px-3.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300 ${
                    metric === m.key ? "bg-primary-600/25 text-white ring-1 ring-primary-400/40" : "text-zinc-400 hover:bg-white/[0.05] hover:text-white"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </ChartTableCard>

          <ChartTableCard
            title="Branch performance by store"
            description="Reservations and pickups are per store. Views and try-ons count only where the shopper's event named a store."
            chart={
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={branchRows} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis dataKey="storeName" {...AXIS} />
                  <YAxis allowDecimals={false} {...AXIS} />
                  <Tooltip content={<ChartTooltip />} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="reservations" name="Reservations" fill={COLORS[0]} {...NO_ANIMATION} />
                  <Bar dataKey="collected" name="Collected" fill={COLORS[4]} {...NO_ANIMATION} />
                </BarChart>
              </ResponsiveContainer>
            }
            columns={[
              { key: "storeName", header: "Store" },
              { key: "views", header: "Views (store named)", align: "right" },
              { key: "tryOns", header: "Try-ons (store named)", align: "right" },
              { key: "reservations", header: "Reservations", align: "right" },
              { key: "collected", header: "Collected", align: "right" },
              { key: "collectedText", header: "Collected / reservations", align: "right", csv: (r) => r.collectedText },
              { key: "unitsOnHand", header: "Units on hand", align: "right" },
              { key: "unitsAvailable", header: "Units available", align: "right" },
            ]}
            rows={branchRows}
            csvName="styllo-branch-performance.csv"
            emptyText="No stores yet. Add a store to see branch performance."
          />

          <ChartTableCard
            title="Low-stock products"
            description={`Variants at or below their low-stock threshold right now${d.lowStock.truncated ? " (first 100 shown)" : ""}. This is current stock, not a period count.`}
            columns={[
              { key: "productName", header: "Product" },
              { key: "sku", header: "SKU" },
              { key: "size", header: "Size" },
              { key: "color", header: "Colour" },
              { key: "storeName", header: "Store" },
              { key: "available", header: "Available", align: "right" },
              { key: "onHand", header: "On hand", align: "right" },
              { key: "reserved", header: "Reserved", align: "right" },
              { key: "threshold", header: "Threshold", align: "right" },
            ]}
            rows={d.lowStock.items.map((r, i) => ({ ...r, _key: `${r.sku}-${r.storeId}-${i}` }))}
            csvName="styllo-low-stock.csv"
            emptyTitle="Nothing is low on stock"
            emptyText="No variant is at or below its low-stock threshold."
          />

          <section aria-labelledby="ret-h" className="glass rounded-2xl p-5">
            <h2 id="ret-h" className="font-display text-lg font-semibold text-white">
              Return rate
            </h2>
            {d.returns.available ? (
              <div className="mt-3 max-w-md">
                <ConversionCard title="Returned units per collected unit" conv={d.returns} basis={d.returns.basis} />
              </div>
            ) : (
              <p className="mt-2 text-sm text-zinc-400">Not shown: {d.returns.reason} Record returns from the inventory page with the reason &quot;return&quot; to see this.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
