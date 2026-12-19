import { useState } from "react";
import { Webhook } from "lucide-react";
import { useApi } from "../platform/useApi.js";
import { ConfirmDialog, DataTable, EmptyState, ErrorState, FormField, Modal, PageHeader, Pagination, TextInput } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { devApi } from "./devApi.js";
import { CopyButton, formatWhen, StatusBadge } from "./common.jsx";
import { EVENT_HELP } from "./samples.js";

const EVENTS = ["catalog.synced", "tryon.session_created", "reservation.created"];

function EndpointForm({ onSubmit, busy, error }) {
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [events, setEvents] = useState(EVENTS);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ url, description, events });
      }}
    >
      {error && <Notice tone="error" role="alert">{error.message}</Notice>}
      <FormField label="Endpoint URL" required hint="Must be https:// (http://localhost is allowed in development).">
        <TextInput type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/styllo/webhooks" required />
      </FormField>
      <FormField label="Description">
        <TextInput value={description} maxLength={120} onChange={(e) => setDescription(e.target.value)} />
      </FormField>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-xs font-semibold text-zinc-300">Events</legend>
        {EVENTS.map((ev) => (
          <label key={ev} className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm">
            <input type="checkbox" className="mt-1 h-4 w-4 accent-violet-500" checked={events.includes(ev)} onChange={(e) => setEvents(e.target.checked ? [...events, ev] : events.filter((x) => x !== ev))} />
            <span>
              <span className="font-mono text-xs text-zinc-100">{ev}</span>
              <span className="block text-xs text-zinc-400">{EVENT_HELP[ev]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex justify-end">
        <MirrorButton type="submit" variant="primary" disabled={busy || !url.trim() || events.length === 0}>
          {busy ? "Adding..." : "Add endpoint"}
        </MirrorButton>
      </div>
    </form>
  );
}

function Deliveries({ endpoints }) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const q = useApi((signal) => devApi.listDeliveries({ page, pageSize: 10, status: status || undefined }, signal), [page, status]);
  const [open, setOpen] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const urlOf = (id) => endpoints.find((e) => e.id === id)?.url || "(deleted endpoint)";
  const items = q.data?.items || [];

  async function retry(d) {
    setBusyId(d.id);
    try {
      await devApi.retryDelivery(d.id);
      q.reload();
    } finally {
      setBusyId(null);
    }
  }
  return (
    <section aria-labelledby="deliv-h" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="deliv-h" className="font-display text-lg font-bold text-white">Delivery log</h2>
        <div className="flex items-center gap-2">
          <label htmlFor="deliv-status" className="text-xs font-semibold text-zinc-300">Status</label>
          <select id="deliv-status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="min-h-11 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-sm text-zinc-100">
            <option value="">All</option>
            <option value="delivered">Delivered</option>
            <option value="pending">Pending retry</option>
            <option value="failed">Failed</option>
          </select>
          <MirrorButton variant="ghost" onClick={q.reload}>Refresh</MirrorButton>
        </div>
      </div>
      {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
      {!q.error && (
        <DataTable
          caption="Webhook deliveries"
          loading={q.loading && !q.data}
          rows={items}
          rowKey={(d) => d.id}
          columns={[
            { key: "type", header: "Event", render: (d) => <code className="text-xs">{d.type}</code> },
            { key: "endpoint", header: "Endpoint", render: (d) => <span className="text-xs">{urlOf(d.endpointId)}</span> },
            { key: "status", header: "Status", render: (d) => <StatusBadge status={d.status} /> },
            { key: "attempts", header: "Attempts", align: "right", render: (d) => `${d.attemptCount}/${d.maxAttempts}` },
            { key: "last", header: "Last result", render: (d) => (d.lastError ? <span className="text-xs text-red-200">{d.lastError}</span> : d.lastStatus ? `HTTP ${d.lastStatus}` : "-") },
            { key: "next", header: "Next retry", render: (d) => (d.status === "pending" ? formatWhen(d.nextAttemptAt) : "-") },
            {
              key: "a",
              header: "",
              render: (d) => (
                <div className="flex gap-1">
                  <MirrorButton variant="ghost" className="min-h-9 px-2.5 py-1.5 text-xs" onClick={() => setOpen(d)} aria-label={`View attempts for ${d.type} ${d.eventId}`}>Details</MirrorButton>
                  {d.status !== "delivered" && (
                    <MirrorButton variant="ghost" className="min-h-9 px-2.5 py-1.5 text-xs" disabled={busyId === d.id} onClick={() => retry(d)}>Retry now</MirrorButton>
                  )}
                </div>
              ),
            },
          ]}
          empty={<EmptyState icon={Webhook} title="No deliveries yet" description="Events appear here once an endpoint is registered and something happens, or after you send a test event." />}
        />
      )}
      <Pagination page={page} pageSize={10} total={q.data?.total || 0} onChange={setPage} />
      <Modal open={Boolean(open)} onClose={() => setOpen(null)} title="Delivery attempts" size="lg">
        {open && (
          <div className="flex flex-col gap-3 text-sm">
            <p className="text-zinc-300">Event <code className="text-xs">{open.eventId}</code> ({open.type})</p>
            <ol className="flex flex-col gap-1.5">
              {(open.log || []).map((a) => (
                <li key={a.attempt} className="flex flex-wrap gap-x-3 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs">
                  <span className="font-semibold text-white">Attempt {a.attempt}</span>
                  <span>{formatWhen(a.at)}</span>
                  <span className={a.ok ? "text-emerald-300" : "text-red-300"}>{a.ok ? "OK" : a.error || "failed"}</span>
                  {a.status ? <span>HTTP {a.status}</span> : null}
                  <span>{a.ms} ms</span>
                </li>
              ))}
              {!open.log?.length && <li className="text-zinc-500">No attempts yet.</li>}
            </ol>
            <details>
              <summary className="cursor-pointer text-xs font-semibold text-zinc-300">Payload</summary>
              <pre tabIndex={0} className="mt-2 max-h-64 overflow-auto rounded-lg bg-black/40 p-3 font-mono text-xs">{JSON.stringify(open.payload, null, 2)}</pre>
            </details>
          </div>
        )}
      </Modal>
    </section>
  );
}

export default function Webhooks() {
  const q = useApi((signal) => devApi.listWebhooks(signal), []);
  const endpoints = Array.isArray(q.data) ? q.data : [];
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [reveal, setReveal] = useState(null);
  const [note, setNote] = useState("");

  async function run(fn) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(e);
      return false;
    } finally {
      setBusy(false);
    }
  }
  const add = (body) =>
    run(async () => {
      setReveal(await devApi.createWebhook(body));
      setAdding(false);
      q.reload();
    });

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow="Test mode"
          title="Webhooks"
          description="Styllo POSTs signed JSON events to your endpoint. Failed deliveries retry with exponential backoff (10s, 20s, 40s, 80s, 160s; six attempts in total)."
          actions={<MirrorButton variant="primary" onClick={() => { setError(null); setAdding(true); }}>Add endpoint</MirrorButton>}
        />
        {note && <Notice tone="success" role="status">{note}</Notice>}
        {reveal && (
          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.07] p-4" role="status">
            <h2 className="text-base font-bold text-white">Copy the signing secret now</h2>
            <p className="mt-1 text-sm text-amber-100/90">Use it to verify the Styllo-Signature header. It is shown only once; rotate it if lost.</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <code className="break-all rounded-lg bg-black/40 px-3 py-2 font-mono text-xs text-zinc-100">{reveal.secret}</code>
              <CopyButton text={reveal.secret} label="Copy secret" />
              <MirrorButton variant="ghost" onClick={() => setReveal(null)}>I saved it</MirrorButton>
            </div>
          </div>
        )}
        {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
        {!q.error && (
          <DataTable
            caption="Webhook endpoints"
            loading={q.loading}
            rows={endpoints}
            rowKey={(e) => e.id}
            columns={[
              { key: "url", header: "URL", render: (e) => <span className="break-all text-xs font-semibold text-white">{e.url}</span> },
              { key: "events", header: "Events", render: (e) => <span className="text-xs">{e.events.join(", ")}</span> },
              { key: "status", header: "Status", render: (e) => <StatusBadge status={e.status} /> },
              {
                key: "a",
                header: "Actions",
                render: (e) => (
                  <div className="flex flex-wrap gap-1">
                    <MirrorButton variant="ghost" className="min-h-9 px-2.5 py-1.5 text-xs" aria-label={`Send test event to ${e.url}`} onClick={() => run(async () => { await devApi.testWebhook(e.id); setNote("Test event queued. Check the delivery log."); })}>Send test event</MirrorButton>
                    <MirrorButton variant="ghost" className="min-h-9 px-2.5 py-1.5 text-xs" aria-label={`${e.status === "active" ? "Disable" : "Enable"} ${e.url}`} onClick={() => run(async () => { await devApi.updateWebhook(e.id, { status: e.status === "active" ? "disabled" : "active" }); q.reload(); })}>{e.status === "active" ? "Disable" : "Enable"}</MirrorButton>
                    <MirrorButton variant="ghost" className="min-h-9 px-2.5 py-1.5 text-xs" aria-label={`Rotate signing secret for ${e.url}`} onClick={() => setConfirm({ kind: "rotate", e })}>Rotate secret</MirrorButton>
                    <MirrorButton variant="danger" className="min-h-9 px-2.5 py-1.5 text-xs" aria-label={`Delete ${e.url}`} onClick={() => setConfirm({ kind: "delete", e })}>Delete</MirrorButton>
                  </div>
                ),
              },
            ]}
            empty={<EmptyState icon={Webhook} title="No endpoints yet" description="Add an HTTPS endpoint to receive catalog, try-on and reservation events." />}
          />
        )}
        {error && !adding && !confirm && <Notice tone="error" role="alert">{error.message}</Notice>}
      </div>

      <Deliveries endpoints={endpoints} />

      <Modal open={adding} onClose={() => setAdding(false)} title="Add webhook endpoint">
        {adding && <EndpointForm onSubmit={add} busy={busy} error={error} />}
      </Modal>
      <ConfirmDialog
        open={Boolean(confirm)}
        danger={confirm?.kind === "delete"}
        busy={busy}
        title={confirm?.kind === "rotate" ? "Rotate signing secret" : "Delete endpoint"}
        confirmLabel={confirm?.kind === "rotate" ? "Rotate" : "Delete"}
        message={confirm?.kind === "rotate" ? "The old secret stops verifying immediately. Update your server with the new one." : `Stop sending events to ${confirm?.e?.url}? Past deliveries stay in the log.`}
        onCancel={() => setConfirm(null)}
        onConfirm={() =>
          run(async () => {
            if (confirm.kind === "rotate") setReveal(await devApi.rotateWebhookSecret(confirm.e.id));
            else await devApi.deleteWebhook(confirm.e.id);
            setConfirm(null);
            q.reload();
          })
        }
      />
    </div>
  );
}
