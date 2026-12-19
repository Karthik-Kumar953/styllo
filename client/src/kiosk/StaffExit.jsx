import { useEffect, useId, useRef, useState } from "react";
import { KeyRound, LogIn, ShieldAlert } from "lucide-react";
import { Modal } from "../platform/ui/index.jsx";
import { Notice } from "../mirror/ui.jsx";
import { BigButton } from "./ui.jsx";
import { kioskApi, staffSignInAndStop } from "./kioskApi.js";
import { getDevice } from "./kioskDevice.js";
import { BROWSER_LOCK_NOTICE, describeExitError, describeSignInError, isPinShape } from "./staffExit.js";

const FIELD =
  "min-h-12 w-full rounded-xl border border-white/15 bg-surface-900 px-4 text-lg text-white placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300";

/**
 * Staff exit for the shopper kiosk. Two ways out, neither is a bare button:
 *  1. the staff PIN the store owner provisioned (verified by the server, limited tries), or
 *  2. a staff / owner sign-in (their token is used once and never kept on this device).
 * `onStopped` runs after the server has ended the kiosk.
 */
export default function StaffExit({ open, pinSet, onClose, onStopped }) {
  const [mode, setMode] = useState(pinSet ? "pin" : "signin");
  const [pin, setPin] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const pinId = useId();
  const emailId = useId();
  const passId = useId();
  const firstRef = useRef(null);

  // Opening always starts clean: nothing typed earlier (a PIN, a password) is kept.
  useEffect(() => {
    if (!open) return;
    setMode(pinSet ? "pin" : "signin");
    setPin("");
    setEmail("");
    setPassword("");
    setBusy(false);
    setMessage(null);
  }, [open, pinSet]);

  useEffect(() => {
    if (open) firstRef.current?.focus();
  }, [open, mode]);

  async function submitPin(e) {
    e.preventDefault();
    if (!isPinShape(pin)) {
      setMessage({ tone: "error", text: "Enter the 6 to 10 digit staff PIN." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await kioskApi.exit(pin);
      setPin("");
      await onStopped();
    } catch (err) {
      const d = describeExitError(err);
      setPin("");
      setMessage({ tone: "error", text: d.message });
      if (d.kind === "locked" || d.kind === "unset" || d.kind === "limited") setMode("signin");
      if (d.kind === "ended") await onStopped();
      setBusy(false);
    }
  }

  async function submitSignIn(e) {
    e.preventDefault();
    const device = getDevice();
    if (!device?.kioskId) {
      await onStopped(); // nothing to stop on the server: just unpair this screen
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await staffSignInAndStop(email.trim(), password, device.kioskId);
      setPassword("");
      await onStopped();
    } catch (err) {
      setPassword("");
      setMessage({ tone: "error", text: describeSignInError(err) });
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={busy ? undefined : onClose} title="Staff only: stop this kiosk" size="sm">
      <div className="flex flex-col gap-4">
        <p className="text-sm leading-relaxed text-zinc-300">
          Stopping ends the kiosk on this screen, clears the shopper session and removes the kiosk credential from this device.
        </p>
        {message && (
          <Notice tone={message.tone} role="alert">
            {message.text}
          </Notice>
        )}

        {mode === "pin" ? (
          <form onSubmit={submitPin} className="flex flex-col gap-3">
            <label htmlFor={pinId} className="text-sm font-semibold text-white">
              Staff PIN
            </label>
            <input
              ref={firstRef}
              id={pinId}
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={10}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
              className={FIELD}
              aria-describedby={`${pinId}-hint`}
            />
            <p id={`${pinId}-hint`} className="text-xs text-zinc-500">
              Set by the store owner. After 5 wrong tries the PIN locks until the owner unlocks it.
            </p>
            <BigButton type="submit" variant="danger" icon={KeyRound} disabled={busy || !isPinShape(pin)}>
              {busy ? "Checking…" : "Stop kiosk"}
            </BigButton>
            <button type="button" onClick={() => { setMode("signin"); setMessage(null); }} className="min-h-11 cursor-pointer self-start text-sm text-zinc-400 underline hover:text-white">
              Sign in as staff instead
            </button>
          </form>
        ) : (
          <form onSubmit={submitSignIn} className="flex flex-col gap-3">
            <label htmlFor={emailId} className="text-sm font-semibold text-white">
              Staff email
            </label>
            <input ref={firstRef} id={emailId} type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} className={FIELD} required />
            <label htmlFor={passId} className="text-sm font-semibold text-white">
              Password
            </label>
            <input id={passId} type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} className={FIELD} required />
            <p className="text-xs text-zinc-500">Used once to stop this kiosk. It is not saved on this screen.</p>
            <BigButton type="submit" variant="danger" icon={LogIn} disabled={busy || !email || !password}>
              {busy ? "Signing in…" : "Sign in and stop kiosk"}
            </BigButton>
            {pinSet && (
              <button type="button" onClick={() => { setMode("pin"); setMessage(null); }} className="min-h-11 cursor-pointer self-start text-sm text-zinc-400 underline hover:text-white">
                Use the staff PIN instead
              </button>
            )}
          </form>
        )}

        <p className="flex gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-xs leading-relaxed text-zinc-400">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <span>{BROWSER_LOCK_NOTICE}</span>
        </p>
      </div>
    </Modal>
  );
}
