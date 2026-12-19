import { useState } from "react";
import { Lock } from "lucide-react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useApi } from "../platform/useApi.js";
import { ErrorState, FormField, PageHeader, SkeletonRows, TextInput, Badge } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { AXIS, COLORS, ChartTableCard, ChartTooltip, DaysSelect, GRID, NO_ANIMATION, StatCard } from "./kit.jsx";
import { fetchPlatform, readAdminToken, writeAdminToken } from "./analyticsApi.js";
import { fmtInr, fmtInt, fmtMs, shortDate } from "./format.js";

function TokenForm({ rejected, onSubmit }) {
  const [token, setToken] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (token.trim()) onSubmit(token.trim());
      }}
      className="glass mx-auto flex max-w-sm flex-col gap-4 rounded-2xl p-6"
    >
      <div className="flex items-center gap-2">
        <Lock className="h-5 w-5 text-primary-300" aria-hidden="true" />
        <h2 className="font-display text-lg font-semibold text-white">Admin access required</h2>
      </div>
      <p role="alert" className="text-sm text-zinc-400">
        {rejected ? "That admin token was not accepted. Check it and try again." : "Enter the admin token to view platform analytics."}
      </p>
      <FormField label="Admin token">
        <TextInput type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
      </FormField>
      <MirrorButton type="submit" variant="primary" disabled={!token.trim()}>
        Unlock
      </MirrorButton>
    </form>
  );
}

const Unavailable = ({ title, reason }) => (
  <section className="glass rounded-2xl p-5">
    <h2 className="font-display text-lg font-semibold text-white">{title}</h2>
    <p className="mt-2 text-sm text-zinc-400">
      <Badge tone="warning">Unavailable</Badge> <span className="ml-1">{reason}</span>
    </p>
  </section>
);

export default function PlatformDashboard() {
  const [days, setDays] = useState(30);
  const [hasToken, setHasToken] = useState(Boolean(readAdminToken()));
  const [tokenVersion, setTokenVersion] = useState(0);
  const q = useApi((signal) => fetchPlatform(days, signal), [days, tokenVersion]);
  const unauthorized = q.error?.status === 401 || q.error?.status === 503;
  const d = q.data;

  if (unauthorized) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow="Platform" title="Platform analytics" />
        {q.error.status === 503 ? (
          <ErrorState error={q.error} title="Admin access is not configured" />
        ) : (
          <TokenForm
            rejected={hasToken}
            onSubmit={(t) => {
              writeAdminToken(t);
              setHasToken(true);
              setTokenVersion((v) => v + 1);
            }}
          />
        )}
      </div>
    );
  }

  const sessionsDays = d?.sessions?.available ? d.sessions.byDay : [];
  const modeRows = d?.sessions?.available ? d.sessions.byMode : [];
  const userRows = d?.activeUsers?.available ? d.activeUsers.series : [];
  const p = d?.previews;
  const lat = d?.latency;
  const spend = d?.spend;

  const dateCol = { key: "date", header: "Date (UTC)" };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Platform"
        title="Platform analytics"
        description="Everything here is counted from rows Styllo recorded. Where a source is missing, the section says so instead of showing zero."
        actions={<DaysSelect value={days} onChange={setDays} />}
      />

      {q.loading && !d && <SkeletonRows rows={6} label="Loading platform analytics" />}
      {q.error && !unauthorized && <ErrorState error={q.error} onRetry={q.reload} title="Couldn't load platform analytics" />}

      {d && (
        <>
          {d.notes?.map((n) => (
            <Notice key={n} tone="warning">{n}</Notice>
          ))}

          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Analyzer sessions" value={d.sessions.available ? fmtInt(d.sessions.total) : null} fallback="Unavailable" hint={`Saved sessions in the last ${d.periodDays} days.`} />
            <StatCard label="Active signed-in users" value={d.activeUsers.available ? fmtInt(d.activeUsers.distinctInPeriod) : null} fallback="Unavailable" hint="Distinct signed-in users with a recorded action. Anonymous visitors are not counted." />
            <StatCard label="Previews requested" value={fmtInt(p.requested)} hint={`${fmtInt(p.succeeded)} succeeded, ${fmtInt(p.failed)} failed, ${fmtInt(p.rejected)} rejected, ${fmtInt(p.reused)} reused.`} />
            <StatCard
              label="Estimated inference spend"
              value={spend.configured ? fmtInr(spend.estimatedSpendInr) : null}
              fallback="Not configured"
              hint={spend.configured ? `${fmtInt(spend.billableImages)} billable images. An estimate, not an invoice.` : spend.note}
            />
          </dl>

          <section aria-labelledby="latency-h" className="glass rounded-2xl p-5">
            <h2 id="latency-h" className="font-display text-lg font-semibold text-white">
              Preview generation latency
            </h2>
            {lat.sampleSize === 0 ? (
              <p className="mt-2 text-sm text-zinc-400">No successful previews recorded in this period, so there is no latency to report.</p>
            ) : (
              <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatCard label="p50 (median)" value={fmtMs(lat.p50Ms)} />
                <StatCard label="p95" value={fmtMs(lat.p95Ms)} />
                <StatCard label="Sample size" value={fmtInt(lat.sampleSize)} hint="Successful new previews with a recorded duration." />
                <StatCard label="Range" value={`${fmtMs(lat.minMs)} to ${fmtMs(lat.maxMs)}`} />
              </dl>
            )}
            {lat.sampleSize > 0 && !lat.reliable && (
              <p className="mt-3 text-xs text-amber-200">Low sample (under 20): treat the percentiles as rough.</p>
            )}
            <p className="mt-3 text-xs text-zinc-500">{lat.basis} {p.retention}</p>
          </section>

          {d.sessions.available ? (
            <ChartTableCard
              title="Sessions over time"
              description={d.sessions.basis}
              chart={
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={sessionsDays} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid stroke={GRID} vertical={false} />
                    <XAxis dataKey="date" tickFormatter={shortDate} {...AXIS} minTickGap={24} />
                    <YAxis allowDecimals={false} {...AXIS} />
                    <Tooltip content={<ChartTooltip />} />
                    <Area type="monotone" dataKey="sessions" name="Sessions" stroke={COLORS[0]} fill={COLORS[0]} fillOpacity={0.2} {...NO_ANIMATION} />
                  </AreaChart>
                </ResponsiveContainer>
              }
              columns={[dateCol, { key: "sessions", header: "Sessions" }]}
              rows={sessionsDays}
              csvName="styllo-sessions-by-day.csv"
              collapsible
            />
          ) : (
            <Unavailable title="Sessions over time" reason={d.sessions.reason} />
          )}

          {d.sessions.available && (
            <ChartTableCard
              title="Input modes"
              description="How people gave Styllo their input (photo, live capture, text, form, decoder, trend radar)."
              chart={
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={modeRows} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid stroke={GRID} vertical={false} />
                    <XAxis dataKey="name" {...AXIS} />
                    <YAxis allowDecimals={false} {...AXIS} />
                    <Tooltip content={<ChartTooltip />} />
                    <Bar dataKey="count" name="Sessions" fill={COLORS[2]} radius={[4, 4, 0, 0]} {...NO_ANIMATION} />
                  </BarChart>
                </ResponsiveContainer>
              }
              columns={[{ key: "name", header: "Input mode" }, { key: "count", header: "Sessions" }]}
              rows={modeRows}
              csvName="styllo-input-modes.csv"
              emptyText="No analyzer sessions were saved in this period."
            />
          )}

          {d.activeUsers.available ? (
            <ChartTableCard
              title="Active signed-in users per day"
              description={d.activeUsers.basis}
              chart={
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={userRows} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid stroke={GRID} vertical={false} />
                    <XAxis dataKey="date" tickFormatter={shortDate} {...AXIS} minTickGap={24} />
                    <YAxis allowDecimals={false} {...AXIS} />
                    <Tooltip content={<ChartTooltip />} />
                    <Line type="monotone" dataKey="users" name="Users" stroke={COLORS[4]} dot={false} strokeWidth={2} {...NO_ANIMATION} />
                  </LineChart>
                </ResponsiveContainer>
              }
              columns={[dateCol, { key: "users", header: "Active users" }]}
              rows={userRows}
              csvName="styllo-active-users-by-day.csv"
              collapsible
            />
          ) : (
            <Unavailable title="Active signed-in users per day" reason={d.activeUsers.reason} />
          )}

          <ChartTableCard
            title="AI usage by provider and model"
            description={`Requests recorded per provider and model (${d.aiUsage.source === "database" ? "from the database" : "from server memory since the last restart"}). Analyzer text models are listed below when sessions are stored.`}
            chart={
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={d.aiUsage.byModel.map((r) => ({ ...r, label: `${r.provider} / ${r.model}` }))} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis dataKey="label" {...AXIS} />
                  <YAxis allowDecimals={false} {...AXIS} />
                  <Tooltip content={<ChartTooltip />} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="succeeded" name="Succeeded" stackId="a" fill={COLORS[4]} {...NO_ANIMATION} />
                  <Bar dataKey="failed" name="Failed" stackId="a" fill={COLORS[6]} {...NO_ANIMATION} />
                </BarChart>
              </ResponsiveContainer>
            }
            columns={[
              { key: "provider", header: "Provider" },
              { key: "model", header: "Model" },
              { key: "type", header: "Type" },
              { key: "requests", header: "Requests", align: "right" },
              { key: "succeeded", header: "Succeeded", align: "right" },
              { key: "failed", header: "Failed", align: "right" },
            ]}
            rows={d.aiUsage.byModel.map((r, i) => ({ ...r, _key: i }))}
            csvName="styllo-ai-usage-by-model.csv"
            emptyText="No AI usage has been recorded yet. Events appear after the server records preview requests (see the mirror route hook)."
          />

          {d.sessions.available && d.sessions.byAiModel.length > 0 && (
            <ChartTableCard
              title="Analyzer sessions by AI model"
              columns={[{ key: "name", header: "Model" }, { key: "count", header: "Sessions", align: "right" }]}
              rows={d.sessions.byAiModel}
              csvName="styllo-sessions-by-ai-model.csv"
            />
          )}

          <ChartTableCard
            title="Preview outcomes"
            description={p.note}
            columns={[{ key: "outcome", header: "Outcome" }, { key: "count", header: "Requests", align: "right" }]}
            rows={
              p.requested
                ? [
                    { outcome: "Requested (all)", count: p.requested },
                    { outcome: "Succeeded", count: p.succeeded },
                    { outcome: "Failed", count: p.failed },
                    { outcome: "Rejected before generation", count: p.rejected },
                    { outcome: "Reused earlier result", count: p.reused },
                  ]
                : []
            }
            csvName="styllo-preview-outcomes.csv"
            emptyText="No preview requests have been recorded in this period."
          />
        </>
      )}
    </div>
  );
}
