import { useState } from "react";
import { Check } from "lucide-react";
import { useApi } from "../../platform/useApi.js";
import { Badge, Button, DataTable, ErrorState, Notice, PageHeader, PanelCard, SkeletonRows } from "../../platform/ui/index.jsx";
import { adminApi } from "../api.js";
import { formatDate, formatPaise } from "../format.js";
import { SaveStatus, SandboxNote, useSave } from "./common.jsx";

const FEATURE_LABELS = (f) => [
  `${f.maxSections} homepage sections`,
  `${f.maxCategories} categories`,
  f.seoPerPage ? "SEO for every page" : "SEO for the home page",
  f.customDomain ? "Custom domain record" : "No custom domain",
  f.removeBranding ? "No Styllo branding" : "Powered by Styllo footer",
  f.apiAccess ? "API access" : null,
].filter(Boolean);

export default function PlanTab() {
  const plan = useApi((signal) => adminApi.plan(signal), []);
  const usage = useApi((signal) => adminApi.usage(signal), []);
  const { saving, error, saved, save } = useSave();
  const [busyPlan, setBusyPlan] = useState(null);
  const reload = () => { plan.reload(); usage.reload(); };

  if ((plan.loading && !plan.data) || (usage.loading && !usage.data)) return <SkeletonRows rows={6} label="Loading plan" />;
  if (plan.error || usage.error) return <ErrorState error={plan.error || usage.error} onRetry={reload} title="Couldn't load plan and usage" />;
  const u = usage.data;
  const current = plan.data.plan.id;
  const c = u.credits;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Account" title="Plan and usage" description="Plans set feature limits and monthly AI credits. Billing is sandbox only." />
      <SandboxNote />
      <section aria-label="Plans" className="grid gap-4 md:grid-cols-3">
        {plan.data.plans.map((p) => (
          <PanelCard key={p.id} eyebrow={p.id === current ? "Current plan" : "Plan"} title={p.name}>
            <div className="flex flex-col gap-3 text-sm">
              <p className="text-2xl font-bold text-white">{p.priceRupeesPerMonth ? `${formatPaise(p.priceRupeesPerMonth * 100)}/mo` : "Free"} <span className="text-xs font-normal text-zinc-500">sandbox pricing</span></p>
              <p className="text-zinc-300">{p.monthlyAiCredits} AI credits a month</p>
              <ul className="flex flex-col gap-1 text-zinc-400">{FEATURE_LABELS(p.features).map((f) => <li key={f} className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />{f}</li>)}</ul>
              {p.id === current ? <Badge tone="success">Your plan</Badge> : (
                <Button variant="primary" disabled={saving} onClick={async () => { setBusyPlan(p.id); await save(() => adminApi.setPlan(p.id)); setBusyPlan(null); reload(); }}>{busyPlan === p.id ? "Switching…" : `Switch to ${p.name} (sandbox)`}</Button>
              )}
            </div>
          </PanelCard>
        ))}
      </section>
      <SaveStatus saved={saved} error={error} />
      <Notice tone="info">Switching plans takes no payment. Upgrading adds the difference in monthly AI credits once; downgrading never removes credits you already have.</Notice>

      <PanelCard eyebrow="AI credits" title="Credits this month">
        <div className="flex flex-col gap-3 text-sm">
          <dl className="grid gap-3 sm:grid-cols-4">
            {[["Balance", c.balance], ["Monthly quota", c.monthlyQuota], ["Used this month", c.spentThisPeriod], ["Period", c.periodKey]].map(([l, v]) => <div key={l}><dt className="text-xs uppercase tracking-wider text-zinc-500">{l}</dt><dd className="text-xl font-bold text-white tabular-nums">{v}</dd></div>)}
          </dl>
          {Object.keys(c.byFeature).length > 0 && <p className="text-zinc-400">By feature: {Object.entries(c.byFeature).map(([k, v]) => `${k} ${v}`).join(", ")}</p>}
          <div><Button disabled={saving} onClick={() => save(async () => { await adminApi.topUp(10); reload(); })}>Add 10 credits (sandbox)</Button></div>
          <DataTable caption="Credit ledger" rows={c.recent} rowKey={(r) => r._id} empty={<p className="text-zinc-500">No credit activity yet.</p>}
            columns={[
              { key: "createdAt", header: "When", render: (r) => formatDate(r.createdAt) },
              { key: "kind", header: "Type" },
              { key: "feature", header: "Feature" },
              { key: "delta", header: "Change", align: "right", render: (r) => (r.delta > 0 ? `+${r.delta}` : r.delta) },
              { key: "balanceAfter", header: "Balance after", align: "right", render: (r) => r.balanceAfter ?? "—" },
            ]} />
        </div>
      </PanelCard>

      <PanelCard eyebrow="Usage" title="Orders and limits">
        <dl className="grid gap-3 text-sm sm:grid-cols-4">
          {[["Orders", u.orders.total], ["Paid revenue (sandbox)", formatPaise(u.orders.paidRevenuePaise)], ["Refunded (sandbox)", formatPaise(u.orders.refundedPaise)], ["Published products", u.catalog.publishedProducts]].map(([l, v]) => <div key={l}><dt className="text-xs uppercase tracking-wider text-zinc-500">{l}</dt><dd className="text-xl font-bold text-white tabular-nums">{v}</dd></div>)}
        </dl>
        {u.limits && <p className="mt-3 text-sm text-zinc-400">Homepage sections {u.limits.sections.used}/{u.limits.sections.max} · Categories {u.limits.categories.used}/{u.limits.categories.max}</p>}
        {Object.keys(u.orders.byStatus).length > 0 && <p className="mt-1 text-sm text-zinc-400">By status: {Object.entries(u.orders.byStatus).map(([k, v]) => `${k.replace("_", " ")} ${v}`).join(", ")}</p>}
      </PanelCard>
    </div>
  );
}
