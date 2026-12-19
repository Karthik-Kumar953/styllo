import { useState } from "react";
import { KeyRound } from "lucide-react";
import { useApi } from "../platform/useApi.js";
import { Badge, ConfirmDialog, DataTable, EmptyState, ErrorState, FormField, Modal, PageHeader, SelectInput, TextArea, TextInput } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { devApi } from "./devApi.js";
import { CopyButton, formatWhen, StatusBadge } from "./common.jsx";
import { parseOrigins, SCOPE_HELP } from "./samples.js";

const PUBLISHABLE_SCOPES = ["catalog:read", "tryon:create"];
const ALL_SCOPES = ["catalog:read", "catalog:write", "tryon:create", "webhooks"];

function ScopePicker({ type, value, onChange }) {
  const options = type === "publishable" ? PUBLISHABLE_SCOPES : ALL_SCOPES;
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-xs font-semibold text-zinc-300">Scopes</legend>
      {options.map((s) => (
        <label key={s} className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm">
          <input
            type="checkbox"
            className="mt-1 h-4 w-4 accent-violet-500"
            checked={value.includes(s)}
            onChange={(e) => onChange(e.target.checked ? [...value, s] : value.filter((x) => x !== s))}
          />
          <span>
            <span className="font-mono text-xs text-zinc-100">{s}</span>
            <span className="block text-xs text-zinc-400">{SCOPE_HELP[s]}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function KeyForm({ initial, onSubmit, busy, error, submitLabel }) {
  const editing = Boolean(initial);
  const [type, setType] = useState(initial?.type || "publishable");
  const [name, setName] = useState(initial?.name || "");
  const [scopes, setScopes] = useState(initial?.scopes || (type === "publishable" ? PUBLISHABLE_SCOPES : ALL_SCOPES));
  const [origins, setOrigins] = useState((initial?.allowedOrigins || []).join("\n"));
  const [rate, setRate] = useState(String(initial?.rateLimitPerMin || 120));

  function changeType(next) {
    setType(next);
    setScopes(next === "publishable" ? PUBLISHABLE_SCOPES : ALL_SCOPES);
  }
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const body = { name, scopes, rateLimitPerMin: Number(rate) };
        if (type === "publishable") body.allowedOrigins = parseOrigins(origins);
        if (!editing) body.type = type;
        onSubmit(body);
      }}
    >
      {error && (
        <Notice tone="error" role="alert">
          {error.message}
        </Notice>
      )}
      {!editing && (
        <FormField label="Key type" hint="Publishable keys are safe in a web page. Secret keys must stay on your server.">
          <SelectInput value={type} onChange={(e) => changeType(e.target.value)}>
            <option value="publishable">Publishable (pk_test_...)</option>
            <option value="secret">Secret (sk_test_...)</option>
          </SelectInput>
        </FormField>
      )}
      <FormField label="Name" required hint="For your own reference, for example 'Storefront' or 'Nightly sync'.">
        <TextInput value={name} maxLength={60} onChange={(e) => setName(e.target.value)} required />
      </FormField>
      <ScopePicker type={type} value={scopes} onChange={setScopes} />
      {type === "publishable" && (
        <FormField label="Allowed origins" hint="One per line, e.g. https://shop.example.com. No wildcards. Browsers on other origins are refused. Styllo's own pages and localhost (outside production) are always allowed.">
          <TextArea rows={3} value={origins} onChange={(e) => setOrigins(e.target.value)} placeholder="https://shop.example.com" spellCheck={false} />
        </FormField>
      )}
      <FormField label="Rate limit (requests per minute)" hint="Per key token bucket, 1 to 6000.">
        <TextInput type="number" min={1} max={6000} value={rate} onChange={(e) => setRate(e.target.value)} required />
      </FormField>
      <div className="flex justify-end">
        <MirrorButton type="submit" variant="primary" disabled={busy || !name.trim() || scopes.length === 0}>
          {busy ? "Saving..." : submitLabel}
        </MirrorButton>
      </div>
    </form>
  );
}

export default function Keys() {
  const q = useApi((signal) => devApi.listKeys(signal), []);
  const keys = Array.isArray(q.data) ? q.data : [];
  const [modal, setModal] = useState(null); // {kind:'create'} | {kind:'edit', key}
  const [confirm, setConfirm] = useState(null); // {kind:'rotate'|'revoke', key}
  const [grace, setGrace] = useState("0");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [reveal, setReveal] = useState(null); // freshly created or rotated key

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

  const create = (body) =>
    run(async () => {
      const k = await devApi.createKey(body);
      setReveal(k);
      setModal(null);
      q.reload();
    });
  const edit = (body) =>
    run(async () => {
      await devApi.updateKey(modal.key.id, body);
      setModal(null);
      q.reload();
    });
  const confirmAction = () =>
    run(async () => {
      if (confirm.kind === "rotate") setReveal(await devApi.rotateKey(confirm.key.id, Number(grace) || 0));
      else await devApi.revokeKey(confirm.key.id);
      setConfirm(null);
      q.reload();
    });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Test mode"
        title="API keys"
        description="Keys authenticate calls to the Styllo API (/api/v1). Everything here is test mode: no live billing or customer data."
        actions={
          <MirrorButton variant="primary" onClick={() => { setError(null); setModal({ kind: "create" }); }}>
            Create key
          </MirrorButton>
        }
      />

      {reveal && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.07] p-4" role="status">
          <h2 className="text-base font-bold text-white">{reveal.type === "secret" ? "Copy your secret key now" : "Your new publishable key"}</h2>
          <p className="mt-1 text-sm text-amber-100/90">
            {reveal.type === "secret"
              ? "This is the only time the full secret key is shown. We store only a hash, so it cannot be recovered; rotate it if lost."
              : "Publishable keys are safe to embed in your storefront."}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <code className="break-all rounded-lg bg-black/40 px-3 py-2 font-mono text-xs text-zinc-100" data-testid="revealed-key">{reveal.key}</code>
            <CopyButton text={reveal.key} label="Copy key" />
            <MirrorButton variant="ghost" onClick={() => setReveal(null)}>
              I saved it
            </MirrorButton>
          </div>
        </div>
      )}

      {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
      {!q.error && (
        <DataTable
          caption="API keys"
          loading={q.loading}
          rows={keys}
          rowKey={(k) => k.id}
          columns={[
            { key: "name", header: "Name", render: (k) => <span className="font-semibold text-white">{k.name}</span> },
            { key: "type", header: "Type", render: (k) => <Badge tone={k.type === "secret" ? "warning" : "info"}>{k.type}</Badge> },
            { key: "hint", header: "Key", render: (k) => <code className="font-mono text-xs">{k.key || k.hint}</code> },
            { key: "scopes", header: "Scopes", render: (k) => <span className="text-xs text-zinc-300">{k.scopes.join(", ")}</span> },
            { key: "origins", header: "Origins", render: (k) => (k.type === "secret" ? <span className="text-zinc-500">server only</span> : k.allowedOrigins.length ? <span className="text-xs">{k.allowedOrigins.join(", ")}</span> : <span className="text-xs text-amber-200">none set</span>) },
            { key: "rate", header: "Limit/min", align: "right", render: (k) => k.rateLimitPerMin },
            { key: "last", header: "Last used", render: (k) => formatWhen(k.lastUsedAt) },
            { key: "status", header: "Status", render: (k) => <StatusBadge status={k.status} /> },
            {
              key: "actions",
              header: "Actions",
              render: (k) =>
                k.status === "active" ? (
                  <div className="flex gap-1">
                    <MirrorButton variant="ghost" className="min-h-9 px-2.5 py-1.5 text-xs" aria-label={`Edit ${k.name}`} onClick={() => { setError(null); setModal({ kind: "edit", key: k }); }}>Edit</MirrorButton>
                    <MirrorButton variant="ghost" className="min-h-9 px-2.5 py-1.5 text-xs" aria-label={`Rotate ${k.name}`} onClick={() => { setError(null); setGrace("0"); setConfirm({ kind: "rotate", key: k }); }}>Rotate</MirrorButton>
                    <MirrorButton variant="danger" className="min-h-9 px-2.5 py-1.5 text-xs" aria-label={`Revoke ${k.name}`} onClick={() => { setError(null); setConfirm({ kind: "revoke", key: k }); }}>Revoke</MirrorButton>
                  </div>
                ) : null,
            },
          ]}
          empty={<EmptyState icon={KeyRound} title="No keys yet" description="Create a publishable key for your storefront and a secret key for catalog sync." />}
        />
      )}

      <Modal open={modal?.kind === "create"} onClose={() => setModal(null)} title="Create API key">
        {modal?.kind === "create" && <KeyForm onSubmit={create} busy={busy} error={error} submitLabel="Create key" />}
      </Modal>
      <Modal open={modal?.kind === "edit"} onClose={() => setModal(null)} title={`Edit ${modal?.key?.name || "key"}`}>
        {modal?.kind === "edit" && <KeyForm initial={modal.key} onSubmit={edit} busy={busy} error={error} submitLabel="Save changes" />}
      </Modal>
      <ConfirmDialog
        open={Boolean(confirm)}
        danger={confirm?.kind === "revoke"}
        busy={busy}
        title={confirm?.kind === "rotate" ? "Rotate key" : "Revoke key"}
        confirmLabel={confirm?.kind === "rotate" ? "Rotate" : "Revoke"}
        message={
          confirm?.kind === "rotate" ? (
            <>
              A new key with the same settings is created. The current key stops working after the grace period.
              <label className="mt-3 block text-xs font-semibold text-zinc-300">
                Grace period (seconds, 0 = immediately)
                <input type="number" min={0} max={604800} value={grace} onChange={(e) => setGrace(e.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 text-sm text-zinc-100" />
              </label>
              {error && <span role="alert" className="mt-2 block text-red-300">{error.message}</span>}
            </>
          ) : (
            <>
              Anything using <strong>{confirm?.key?.name}</strong> will immediately get 401 errors. This cannot be undone.
              {error && <span role="alert" className="mt-2 block text-red-300">{error.message}</span>}
            </>
          )
        }
        onConfirm={confirmAction}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
