import { useState } from "react";
import { Activity } from "lucide-react";
import { useApi } from "../platform/useApi.js";
import { DataTable, EmptyState, ErrorState, PageHeader, SelectInput } from "../platform/ui/index.jsx";
import { MirrorButton } from "../mirror/ui.jsx";
import { devApi } from "./devApi.js";

function Stat({ label, value, tone = "text-white" }) {
  return (
    <div className="glass rounded-2xl p-4">
      <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">{label}</p>
      <p className={`mt-1 font-display text-2xl font-bold tabular-nums ${tone}`}>{value}</p>
    </div>
  );
}

export default function Usage() {
  const [days, setDays] = useState("7");
  const q = useApi((signal) => devApi.usage(days, signal), [days]);
  const u = q.data;
  const max = u ? Math.max(1, ...u.byDay.map((d) => d.total)) : 1;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Test mode"
        title="Usage"
        description="Requests made with your API keys, counted by the server (UTC days). Requests with a missing or invalid key are not attributed to anyone and are not counted."
        actions={
          <>
            <label htmlFor="usage-days" className="sr-only">Period</label>
            <SelectInput id="usage-days" value={days} onChange={(e) => setDays(e.target.value)} className="w-auto">
              <option value="1">Today</option>
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
            </SelectInput>
            <MirrorButton variant="ghost" onClick={q.reload}>Refresh</MirrorButton>
          </>
        }
      />
      {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
      {!q.error && q.loading && !u && <p role="status" className="text-sm text-zinc-400">Loading usage...</p>}
      {u && u.totals.total === 0 && <EmptyState icon={Activity} title="No API calls yet" description="Make a request with one of your keys, for example from the API tester, and it will show up here." />}
      {u && u.totals.total > 0 && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Stat label="Requests" value={u.totals.total} />
            <Stat label="Succeeded" value={u.totals.ok} tone="text-emerald-300" />
            <Stat label="Client errors" value={u.totals.clientError} tone="text-amber-200" />
            <Stat label="Rate limited" value={u.totals.rateLimited} tone="text-amber-200" />
            <Stat label="Server errors" value={u.totals.serverError} tone="text-red-300" />
          </div>
          <section aria-labelledby="by-day" className="glass rounded-2xl p-4">
            <h2 id="by-day" className="mb-3 text-sm font-semibold text-white">Requests per day</h2>
            <ul className="flex flex-col gap-1.5">
              {u.byDay.map((d) => (
                <li key={d.day} className="grid grid-cols-[6rem_1fr_3rem] items-center gap-3 text-xs">
                  <span className="text-zinc-400">{d.day}</span>
                  <span className="h-3 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden="true">
                    <span className="block h-full rounded-full bg-primary-500" style={{ width: `${(d.total / max) * 100}%` }} />
                  </span>
                  <span className="text-right tabular-nums text-zinc-200">{d.total}</span>
                </li>
              ))}
            </ul>
          </section>
          <DataTable
            caption="Requests by route"
            rows={u.byRoute}
            rowKey={(r) => r.route}
            columns={[
              { key: "route", header: "Route", render: (r) => <code className="text-xs">{r.route}</code> },
              { key: "total", header: "Total", align: "right" },
              { key: "ok", header: "OK", align: "right" },
              { key: "clientError", header: "4xx", align: "right" },
              { key: "rateLimited", header: "429", align: "right" },
              { key: "serverError", header: "5xx", align: "right" },
            ]}
          />
        </>
      )}
    </div>
  );
}
