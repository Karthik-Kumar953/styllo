/**
 * Pure helpers for the kiosk's staff exit. The PIN is verified by the SERVER
 * (scrypt hash, per-kiosk attempt limit); nothing here decides who may exit.
 */

/** What an owner may choose: 6 to 10 digits. Mirrors the server rule (the server is the authority). */
export const PIN_PATTERN = /^\d{6,10}$/;
export const isPinShape = (pin) => typeof pin === "string" && PIN_PATTERN.test(pin);

/** Shown wherever staff exit or kiosk lock-down is described. Honest about the limits of a web page. */
export const BROWSER_LOCK_NOTICE =
  "This is a browser-level lock only. It cannot stop someone closing the tab or browser, using operating-system shortcuts (Alt+F4, Ctrl+W, the Windows or Home key) or restarting the device. For a locked-down kiosk, also use the device's own kiosk mode (for example Windows assigned access, Android screen pinning or iPad Guided Access).";

/** Map an API failure from POST /api/kiosk/exit to something the dialog can act on. */
export function describeExitError(err) {
  const status = err && err.status;
  const code = err && err.code;
  if (code === "exit_pin_locked" || status === 423) {
    return { kind: "locked", message: "Too many wrong PIN tries. The owner can unlock this kiosk, or a staff member can sign in below to stop it.", attemptsLeft: 0 };
  }
  if (code === "exit_pin_invalid") {
    const left = err.details && Number.isInteger(err.details.attemptsLeft) ? err.details.attemptsLeft : null;
    return { kind: "wrong", message: left === null ? "That PIN is not right." : `That PIN is not right. ${left} ${left === 1 ? "try" : "tries"} left.`, attemptsLeft: left };
  }
  if (code === "exit_pin_not_set") {
    return { kind: "unset", message: "No staff PIN has been set for this store. A staff member can sign in below to stop the kiosk.", attemptsLeft: null };
  }
  if (status === 429) return { kind: "limited", message: "Too many attempts. Wait a few minutes, or sign in as staff below.", attemptsLeft: null };
  if (status === 401) return { kind: "ended", message: "This kiosk session has already ended.", attemptsLeft: null };
  if (code === "network_error" || status === 0) return { kind: "network", message: "Couldn't reach the Styllo server. Check the connection and try again.", attemptsLeft: null };
  return { kind: "other", message: (err && err.message) || "Couldn't stop the kiosk.", attemptsLeft: null };
}

/** Map a staff sign-in failure (POST /api/auth/login, DELETE /staff/sessions/:id) to a message. */
export function describeSignInError(err) {
  const status = err && err.status;
  if (status === 401) return "Email or password is not right.";
  if (status === 403) return "That account can't stop this kiosk.";
  if (status === 404) return "That account doesn't manage this store's kiosk.";
  if (status === 429) return "Too many sign-in attempts. Wait a few minutes and try again.";
  return (err && err.message) || "Couldn't sign in.";
}
