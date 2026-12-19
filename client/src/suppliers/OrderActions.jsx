import { useState } from "react";
import { Modal } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { Field } from "./common.jsx";
import { TextArea, TextInput } from "../platform/ui/index.jsx";
import { orderActions, shipmentToPayload } from "./logic.js";
import { post } from "./common.jsx";

/**
 * Buttons for the transitions the signed-in role may perform. Every action is
 * confirmed in a dialog and sent as one explicit request; the server enforces
 * the real rules. `onDeliver` opens the retailer's delivery dialog.
 */
export default function OrderActions({ order, role, path, onDone, onDeliver }) {
  const actions = orderActions(order.status, role);
  const [active, setActive] = useState(null);
  const [note, setNote] = useState("");
  const [ship, setShip] = useState({ carrier: "", reference: "", expectedDeliveryDate: "", note: "" });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  if (!actions.length) return null;

  function open(a) {
    if (a.delivery) return onDeliver?.();
    setActive(a);
    setNote("");
    setErrors({});
    setError(null);
  }

  async function confirm() {
    setError(null);
    const body = { to: active.to };
    if (active.needsNote) {
      if (note.trim().length < 3) {
        setErrors({ note: "Give a short reason (at least 3 characters)." });
        return;
      }
      body.note = note.trim();
    } else if (note.trim()) body.note = note.trim();
    if (active.shipment) {
      const r = shipmentToPayload(ship);
      if (r.errors) {
        setErrors(r.errors);
        return;
      }
      Object.assign(body, r.body);
    }
    setBusy(true);
    try {
      const updated = await post(`${path}/${order._id}/transition`, body);
      setActive(null);
      onDone?.(updated);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {actions.map((a) => (
          <MirrorButton key={a.to} variant={a.tone === "danger" ? "danger" : "primary"} onClick={() => open(a)}>
            {a.label}
          </MirrorButton>
        ))}
      </div>
      <Modal
        open={Boolean(active)}
        onClose={() => !busy && setActive(null)}
        title={active?.label || ""}
        size="sm"
        footer={
          <>
            <MirrorButton variant="ghost" onClick={() => setActive(null)} disabled={busy}>
              Back
            </MirrorButton>
            <MirrorButton variant={active?.tone === "danger" ? "danger" : "primary"} onClick={confirm} disabled={busy}>
              {busy ? "Working…" : active?.label}
            </MirrorButton>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm text-zinc-300">{active?.confirm}</p>
          {active?.shipment && (
            <>
              <Field label="Carrier or courier" required error={errors.carrier}>
                <TextInput value={ship.carrier} onChange={(e) => setShip({ ...ship, carrier: e.target.value })} maxLength={80} />
              </Field>
              <Field label="Tracking or reference number" hint="Typed in by you. Styllo does not contact the carrier.">
                <TextInput value={ship.reference} onChange={(e) => setShip({ ...ship, reference: e.target.value })} maxLength={80} />
              </Field>
              <Field label="Expected delivery date" error={errors.expectedDeliveryDate}>
                <TextInput type="date" value={ship.expectedDeliveryDate} onChange={(e) => setShip({ ...ship, expectedDeliveryDate: e.target.value })} />
              </Field>
            </>
          )}
          <Field label={active?.needsNote ? "Reason" : "Note (optional)"} required={active?.needsNote} error={errors.note}>
            <TextArea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </Field>
          {error && <Notice tone="error" role="alert">{error}</Notice>}
        </div>
      </Modal>
    </>
  );
}
