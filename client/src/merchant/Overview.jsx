import { Link } from "react-router-dom";
import { BarChart3 } from "lucide-react";
import { api } from "../platform/apiClient.js";
import { useApi } from "../platform/useApi.js";
import { EmptyState, ErrorState, PageHeader, Skeleton } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { MERCHANT_BASE } from "./common.jsx";
import { readAnalytics } from "./analytics.js";

const CARD_HINTS = {
  views: "Times shoppers opened one of your product pages.",
  tryOns: "Times shoppers started a Mirror try-on of one of your products.",
  reservations: "Reserve-and-collect holds placed by shoppers.",
  collected: "Reservations marked collected in store.",
};

export default function Overview() {
  const q = useApi((signal) => api.get("/api/merchant/analytics", { signal }), []);
  const metrics = q.data ? readAnalytics(q.data) : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Merchant"
        title="Overview"
        description="Counts come only from events Styllo has recorded for your products. Nothing is estimated."
        actions={
          <Link to={`${MERCHANT_BASE}/add`}>
            <MirrorButton variant="primary" tabIndex={-1}>
              Add product from photo
            </MirrorButton>
          </Link>
        }
      />

      {q.loading && (
        <div role="status" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <span className="sr-only">Loading analytics…</span>
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      )}
      {q.error && <ErrorState error={q.error} onRetry={q.reload} title="Couldn't load analytics" />}

      {metrics && (
        <>
          {!metrics.hasAnyData && (
            <Notice tone="info" icon={BarChart3}>
              <strong className="font-semibold text-white">No data yet.</strong> Views, try-ons and reservations appear here as
              shoppers interact with your published products.
            </Notice>
          )}
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {metrics.cards.map((c) => (
              <div key={c.key} className="glass rounded-2xl p-4">
                <dt className="text-xs font-bold uppercase tracking-wider text-zinc-500">{c.label}</dt>
                <dd className="mt-2 font-display text-3xl font-bold text-white tabular-nums">
                  {c.value === null ? <span className="text-base font-medium text-zinc-500">No data yet</span> : c.value}
                </dd>
                <p className="mt-2 text-xs leading-relaxed text-zinc-500">{CARD_HINTS[c.key]}</p>
              </div>
            ))}
          </dl>
          <p className="text-xs text-zinc-500">
            Views, try-ons, reservations and collected are different things: a view is not a sale, and a reservation is
            collected only once you mark it so.
          </p>

          {metrics.topProducts.length > 0 && (
            <section aria-labelledby="top-products" className="glass rounded-2xl p-5">
              <h2 id="top-products" className="mb-3 font-display text-lg font-semibold text-white">
                By product
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full min-w-max text-left text-sm">
                  <caption className="sr-only">Recorded events by product</caption>
                  <thead>
                    <tr className="text-xs uppercase tracking-wider text-zinc-500">
                      <th scope="col" className="py-2 pr-4">Product</th>
                      <th scope="col" className="py-2 pr-4 text-right">Views</th>
                      <th scope="col" className="py-2 pr-4 text-right">Try-ons</th>
                      <th scope="col" className="py-2 pr-4 text-right">Reservations</th>
                      <th scope="col" className="py-2 text-right">Collected</th>
                    </tr>
                  </thead>
                  <tbody>
                    {metrics.topProducts.map((p, i) => (
                      <tr key={p.id ?? i} className="border-t border-white/[0.05]">
                        <th scope="row" className="py-2 pr-4 font-medium text-zinc-200">{p.name}</th>
                        {["views", "tryOns", "reservations", "collected"].map((k) => (
                          <td key={k} className="py-2 pr-4 text-right tabular-nums text-zinc-300">
                            {p[k] ?? "—"}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
      {!q.loading && !q.error && !q.data && (
        <EmptyState title="No data yet" description="Analytics will appear once shoppers interact with your products." />
      )}
    </div>
  );
}
