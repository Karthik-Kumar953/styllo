import { useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { ArrowLeft, CalendarCheck, CheckCircle2 } from "lucide-react";
import { api } from "../platform/apiClient.js";
import { useApi } from "../platform/useApi.js";
import { RequireCustomer } from "./RequireCustomer.jsx";
import { Badge, ConfirmDialog, EmptyState, ErrorState, SkeletonRows } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { SHOP_BASE } from "./parts.jsx";
import { normalizeReservation } from "./shopModel.js";

const TONE = { collected: "success", ready: "success", confirmed: "info", cancelled: "danger", expired: "neutral" };
const CANCELLABLE = (s) => !["collected", "cancelled", "expired"].includes(s);

function fmt(value) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** The API nests size/color/sku under `variant`; the shared normaliser reads them at the top level. */
function toCard(raw) {
  const v = raw?.variant ?? {};
  const r = normalizeReservation({ ...raw, size: raw?.size ?? v.size, color: raw?.color ?? v.color, sku: raw?.sku ?? v.sku });
  return { ...r, itemListed: raw?.itemListed !== false };
}

function useMyReservations() {
  const q = useApi((signal) => api.get("/api/marketplace/reservations", { signal }), []);
  const list = (Array.isArray(q.data) ? q.data : q.data?.items ?? q.data?.reservations ?? []).map(toCard);
  return { ...q, list };
}

/** Releases (cancels) a reservation; returns helpers for the confirm dialog. */
function useCancel(onDone) {
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await api.delete(`/api/marketplace/reservations/${target.id}`);
      setTarget(null);
      onDone?.();
    } catch (err) {
      setError(err.message);
      setTarget(null);
    } finally {
      setBusy(false);
    }
  }
  const dialog = (
    <ConfirmDialog
      open={Boolean(target)}
      danger
      title="Cancel this reservation?"
      message="The item is released back to the store so someone else can buy it. You can reserve again later if it's still in stock."
      confirmLabel="Cancel reservation"
      busy={busy}
      onConfirm={confirm}
      onCancel={() => setTarget(null)}
    />
  );
  return { ask: setTarget, dialog, error };
}

function ReservationCard({ r, onCancel }) {
  return (
    <li className="glass flex flex-col gap-3 rounded-2xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-semibold text-white">{r.productName || "Item no longer listed"}</h2>
          {r.productName && !r.itemListed && <p className="text-xs text-amber-300">This item is no longer listed.</p>}
          <p className="text-sm text-zinc-400">{[r.size && `Size ${r.size}`, r.color, r.qty && `Qty ${r.qty}`].filter(Boolean).join(" · ")}</p>
        </div>
        <Badge tone={TONE[r.status] ?? "warning"}>{r.status}</Badge>
      </div>
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-zinc-500">Collect from</dt>
          <dd className="text-zinc-200">{r.storeName || "Store no longer listed"}{r.storeAddress ? `, ${r.storeAddress}` : ""}</dd>
        </div>
        <div>
          <dt className="text-xs text-zinc-500">Hold expires</dt>
          <dd className="text-zinc-200">{fmt(r.expiresAt)}</dd>
        </div>
        <div>
          <dt className="text-xs text-zinc-500">Reservation ID</dt>
          <dd className="break-all font-mono text-xs text-zinc-300">{r.id}</dd>
        </div>
      </dl>
      <div className="flex flex-wrap gap-2">
        {r.storeId && (
          <Link to={`${SHOP_BASE}/stores/${r.storeId}`}>
            <MirrorButton variant="secondary" tabIndex={-1}>Store details</MirrorButton>
          </Link>
        )}
        {onCancel && CANCELLABLE(r.status) && (
          <MirrorButton variant="danger" onClick={() => onCancel(r)}>Cancel reservation</MirrorButton>
        )}
      </div>
    </li>
  );
}

export function MyReservations() {
  return (
    <RequireCustomer>
      <MyReservationsInner />
    </RequireCustomer>
  );
}

function MyReservationsInner() {
  const q = useMyReservations();
  const cancel = useCancel(q.reload);
  return (
    <div className="flex flex-col gap-6">
      <Link to={SHOP_BASE} className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm text-zinc-400 hover:text-white focus-visible:outline-2 focus-visible:outline-primary-300">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to shop
      </Link>
      <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">My reservations</h1>
      {cancel.error && <Notice tone="error" role="alert">{cancel.error}</Notice>}
      {q.loading && !q.data && <SkeletonRows rows={3} label="Loading reservations" />}
      {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
      {q.data && q.list.length === 0 && (
        <EmptyState
          icon={CalendarCheck}
          title="No reservations yet"
          description="Reserve an item online and collect it from the store within 24 hours."
          action={<Link to={SHOP_BASE}><MirrorButton variant="primary" tabIndex={-1}>Find something to reserve</MirrorButton></Link>}
        />
      )}
      <ul className="flex flex-col gap-3">
        {q.list.map((r) => (
          <ReservationCard key={r.id} r={r} onCancel={cancel.ask} />
        ))}
      </ul>
      {cancel.dialog}
    </div>
  );
}

/** Shown right after reserving. Falls back to the list if opened directly. */
export function ReservationConfirmation() {
  return (
    <RequireCustomer>
      <ConfirmationInner />
    </RequireCustomer>
  );
}

function ConfirmationInner() {
  const { id } = useParams();
  const { state } = useLocation();
  const fromState = state?.reservation ? toCard(state.reservation) : null;
  const q = useMyReservations();
  const fromList = q.list.find((r) => r.id === id) ?? null;
  const merged = fromList
    ? { ...fromState, ...Object.fromEntries(Object.entries(fromList).filter(([, v]) => v !== "" && v !== null)) }
    : fromState
      ? {
          ...fromState,
          productName: fromState.productName || state?.productName || "",
          size: fromState.size || state?.variant?.size || "",
          color: fromState.color || state?.variant?.color || "",
          storeName: fromState.storeName || state?.storeName || "",
        }
      : null;
  const cancel = useCancel(q.reload);
  const justMade = Boolean(fromState) && merged?.status !== "cancelled";

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      {merged ? (
        <>
          <div className="flex items-center gap-3">
            <CheckCircle2 className={`h-8 w-8 ${merged.status === "cancelled" ? "text-zinc-500" : "text-emerald-400"}`} aria-hidden="true" />
            <div>
              <h1 className="font-display text-2xl font-bold text-white" tabIndex={-1}>
                {merged.status === "cancelled" ? "Reservation cancelled" : justMade ? "You're all set" : "Reservation"}
              </h1>
              <p className="text-sm text-zinc-400">
                {merged.status === "cancelled" ? "The item has been released." : "Show your reservation ID at the store counter. Payment is in store."}
              </p>
            </div>
          </div>
          {cancel.error && <Notice tone="error" role="alert">{cancel.error}</Notice>}
          <ul>
            <ReservationCard r={merged} onCancel={cancel.ask} />
          </ul>
          <div className="flex flex-wrap gap-2">
            <Link to={`${SHOP_BASE}/reservations`}>
              <MirrorButton variant="secondary" tabIndex={-1}>All my reservations</MirrorButton>
            </Link>
            <Link to={SHOP_BASE}>
              <MirrorButton variant="ghost" tabIndex={-1}>Keep shopping</MirrorButton>
            </Link>
          </div>
          {cancel.dialog}
        </>
      ) : q.loading ? (
        <SkeletonRows rows={2} label="Loading reservation" />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : (
        <EmptyState title="Reservation not found" description="It may belong to another account." action={<Link to={`${SHOP_BASE}/reservations`}><MirrorButton variant="secondary" tabIndex={-1}>My reservations</MirrorButton></Link>} />
      )}
    </div>
  );
}
