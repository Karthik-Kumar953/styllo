import { useState } from "react";
import { KeyRound, ShieldAlert, Trash2 } from "lucide-react";
import { useAuth } from "../../platform/auth.jsx";
import { useApi } from "../../platform/useApi.js";
import { FormField, Skeleton, TextInput } from "../../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../../mirror/ui.jsx";
import { staffKioskApi } from "../../kiosk/kioskApi.js";
import { BROWSER_LOCK_NOTICE } from "../../kiosk/staffExit.js";
import { checkNewPin } from "./pinForm.js";
import { formatDateTime } from "../common.jsx";

/**
 * Owner-only: provision or reset the staff exit PIN for this store's kiosks. There is no default PIN.
 * Until one is set, staff stop a kiosk by signing in. Setting a new PIN also unlocks any kiosk that
 * locked after too many wrong tries. The PIN is sent once over HTTPS, hashed on the server and never shown again.
 */
export default function ExitPinCard({ onChanged }) {
  const { role } = useAuth();
  const isOwner = role === "merchant_owner";
  const status = useApi((signal) => staffKioskApi.exitPinStatus(signal), []);
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const configured = Boolean(status.data?.configured);

  async function save(e) {
    e.preventDefault();
    const problem = checkNewPin(pin, again);
    if (problem) {
      setMessage({ tone: "error", text: problem });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await staffKioskApi.setExitPin(pin);
      setMessage({ tone: "success", text: configured ? "Staff PIN changed. Any locked kiosk is unlocked." : "Staff PIN set. Kiosks now accept it for staff exit." });
      onChanged?.();
      status.reload();
    } catch (err) {
      setMessage({ tone: "error", text: err.message });
    } finally {
      setPin("");
      setAgain("");
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setMessage(null);
    try {
      await staffKioskApi.clearExitPin();
      setMessage({ tone: "success", text: "Staff PIN removed. Staff will need to sign in to stop a kiosk." });
      status.reload();
    } catch (err) {
      setMessage({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Staff exit PIN" className="glass flex flex-col gap-3 rounded-2xl p-5">
      <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-white">
        <KeyRound className="h-5 w-5 text-primary-300" aria-hidden="true" /> Staff exit PIN
      </h2>
      {status.loading && !status.data ? (
        <Skeleton className="h-10 w-full" />
      ) : (
        <p className="text-sm text-zinc-300">
          {configured
            ? `A PIN is set${status.data.updatedAt ? ` (changed ${formatDateTime(status.data.updatedAt)})` : ""}. Staff can stop a kiosk with it. 5 wrong tries lock that kiosk's PIN until you unlock or reset it.`
            : "No PIN is set. Until you set one, staff must sign in to stop a kiosk."}
        </p>
      )}
      {!isOwner ? (
        <Notice tone="info">Only the store owner can set or change the staff PIN.</Notice>
      ) : (
        <form onSubmit={save} className="flex flex-col gap-3">
          <FormField label={configured ? "New PIN" : "PIN"} hint="6 to 10 digits. Avoid easy ones like 123456.">
            <TextInput type="password" inputMode="numeric" autoComplete="new-password" maxLength={10} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
          </FormField>
          <FormField label="Repeat PIN">
            <TextInput type="password" inputMode="numeric" autoComplete="new-password" maxLength={10} value={again} onChange={(e) => setAgain(e.target.value.replace(/\D/g, ""))} />
          </FormField>
          {message && (
            <Notice tone={message.tone} role={message.tone === "error" ? "alert" : "status"}>
              {message.text}
            </Notice>
          )}
          <div className="flex flex-wrap gap-2">
            <MirrorButton type="submit" variant="primary" icon={KeyRound} disabled={busy || !pin}>
              {configured ? "Change PIN" : "Set PIN"}
            </MirrorButton>
            {configured && (
              <MirrorButton variant="danger" icon={Trash2} onClick={remove} disabled={busy}>
                Remove PIN
              </MirrorButton>
            )}
          </div>
        </form>
      )}
      <p className="flex gap-2 text-xs leading-relaxed text-zinc-500">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
        <span>{BROWSER_LOCK_NOTICE}</span>
      </p>
    </section>
  );
}
