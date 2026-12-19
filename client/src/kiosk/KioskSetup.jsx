import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { LockOpen, MonitorPlay, Power } from "lucide-react";
import AppShell from "../platform/AppShell.jsx";
import RequireRole from "../platform/RequireRole.jsx";
import { MERCHANT_ROLES } from "../platform/auth.jsx";
import { useApi } from "../platform/useApi.js";
import { api } from "../platform/apiClient.js";
import { EmptyState, ErrorState, FormField, PageHeader, SelectInput, Skeleton, TextInput } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { asItems, formatDateTime, idOf } from "../merchant/common.jsx";
import { getDevice, saveDevice } from "./kioskDevice.js";
import { staffKioskApi } from "./kioskApi.js";
import { KIOSK_RUN } from "./constants.js";
import ExitPinCard from "../merchant/kiosk/ExitPinCard.jsx";

function Setup() {
  const navigate = useNavigate();
  const stores = useApi((signal) => api.get("/api/merchant/stores", { signal }), []);
  const sessions = useApi((signal) => staffKioskApi.sessions(signal), []);
  const [storeId, setStoreId] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const existing = getDevice();

  const list = asItems(stores.data, "stores").filter((s) => s.active !== false);
  const chosen = storeId || (list.length === 1 ? idOf(list[0]) : "");

  async function start(e) {
    e.preventDefault();
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      const r = await staffKioskApi.start(chosen, label.trim());
      saveDevice({ token: r.token, kioskId: r.kiosk._id, storeId: r.kiosk.storeId, storeName: r.kiosk.storeName, expiresAt: r.expiresAt });
      navigate(KIOSK_RUN, { replace: true }); // KioskRun drops the staff sign-in so the device keeps only the kiosk token
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  async function unlock(id) {
    try {
      await staffKioskApi.unlockSession(id);
    } catch (err) {
      setError(err);
    } finally {
      sessions.reload();
    }
  }

  async function end(id) {
    try {
      await staffKioskApi.endSession(id);
    } finally {
      sessions.reload();
    }
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <PageHeader eyebrow="Smart mirror" title="Start a store kiosk" description="Turns this screen into a shopper kiosk for one store: browse what's in stock, scan tags, shortlist and request a trial room. No shopper account needed." />
      {existing && (
        <Notice tone="info">
          This screen is already running the kiosk for {existing.storeName || "a store"}.{" "}
          <button type="button" className="font-semibold underline" onClick={() => navigate(KIOSK_RUN)}>
            Resume it
          </button>
        </Notice>
      )}
      {stores.error ? (
        <ErrorState error={stores.error} onRetry={stores.reload} />
      ) : stores.loading && !stores.data ? (
        <Skeleton className="h-40 w-full" />
      ) : !list.length ? (
        <EmptyState icon={MonitorPlay} title="Add a store first" description="A kiosk shows one store's stock. Create a store under Merchant, then Stores." />
      ) : (
        <form onSubmit={start} className="glass flex flex-col gap-4 rounded-2xl p-5">
          <FormField label="Store" required>
            <SelectInput value={chosen} onChange={(e) => setStoreId(e.target.value)} required>
              <option value="">Choose a store…</option>
              {list.map((s) => (
                <option key={idOf(s)} value={idOf(s)}>
                  {s.name}
                </option>
              ))}
            </SelectInput>
          </FormField>
          <FormField label="Label" hint="Optional, e.g. “Front door mirror”. Helps you tell kiosks apart.">
            <TextInput value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} />
          </FormField>
          <Notice tone="info">
            Starting signs you out of this device. The kiosk keeps a token that works for this store only, cannot read customer data and ends after 12 hours or when you end it here.
          </Notice>
          {error && <Notice tone="error" role="alert">{error.message}</Notice>}
          <MirrorButton type="submit" variant="primary" icon={MonitorPlay} disabled={busy || !chosen}>
            {busy ? "Starting…" : "Start kiosk for this store"}
          </MirrorButton>
        </form>
      )}

      <ExitPinCard onChanged={sessions.reload} />

      <section aria-label="Active kiosks" className="flex flex-col gap-2">
        <h2 className="font-display text-lg font-semibold text-white">Active kiosks</h2>
        {sessions.error ? (
          <ErrorState error={sessions.error} onRetry={sessions.reload} />
        ) : (
          <ul className="flex flex-col gap-2">
            {asItems(sessions.data).map((k) => (
              <li key={k._id} className="glass flex items-center justify-between gap-3 rounded-xl p-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-white">
                    {k.label || k.storeName || "Kiosk"}
                    {k.pinLocked && <span className="ml-2 rounded bg-amber-400/15 px-1.5 py-0.5 text-xs text-amber-200">PIN locked</span>}
                  </p>
                  <p className="text-xs text-zinc-400">
                    {k.storeName} · started {formatDateTime(k.createdAt)} · ends {formatDateTime(k.expiresAt)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {k.pinLocked && (
                    <MirrorButton icon={LockOpen} onClick={() => unlock(k._id)} title="Lift the staff PIN lockout (owner only)">
                      Unlock PIN
                    </MirrorButton>
                  )}
                  <MirrorButton variant="danger" icon={Power} onClick={() => end(k._id)}>
                    End
                  </MirrorButton>
                </div>
              </li>
            ))}
            {!asItems(sessions.data).length && !sessions.loading && <li className="text-sm text-zinc-500">No kiosks running.</li>}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function KioskSetup() {
  return (
    <AppShell>
      <RequireRole roles={MERCHANT_ROLES}>
        <Setup />
      </RequireRole>
    </AppShell>
  );
}
