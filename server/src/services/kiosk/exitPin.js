const crypto = require("crypto");
const { ApiError, E } = require("../commerce/errors");
const { isId } = require("../commerce/util");
const { isPlainObject } = require("../commerce/validate");
const { hashPassword, verifyPassword } = require("../auth/passwords");
const C = require("./constants");

/**
 * Staff exit PIN for a store kiosk.
 *
 * There is NO default PIN: until the owner sets one, the only staff exit is a
 * staff sign-in (DELETE /staff/sessions/:id with a merchant token). The PIN is
 * 6 to 10 digits, peppered with a key derived from the server's auth secret and
 * stored as an scrypt hash (never plain, never client-side only). Wrong tries
 * are counted per kiosk: PIN_MAX_FAILS inside PIN_FAIL_WINDOW_MS locks the
 * kiosk's PIN until the owner re-authenticates (sets/resets the PIN or presses
 * "unlock"). While locked the PIN is not even checked, so there is no oracle.
 */

const PIN_RE = /^\d{6,10}$/;
const WEAK = new Set(["000000", "111111", "222222", "333333", "444444", "555555", "666666", "777777", "888888", "999999", "123456", "654321", "123123", "112233", "121212", "696969", "012345", "123456789", "1234567890", "0123456789", "000000000", "00000000", "12345678", "87654321", "11111111"]);

function validatePinFormat(pin) {
  if (typeof pin !== "string" || !PIN_RE.test(pin)) throw E.badRequest("The staff PIN must be 6 to 10 digits.");
  if (WEAK.has(pin) || /^(\d)\1+$/.test(pin)) throw E.badRequest("That PIN is too easy to guess. Choose a less obvious one.");
  return pin;
}

function createExitPinService({ secret }) {
  if (!secret) throw new Error("secret required");
  const pepperKey = crypto.createHmac("sha256", secret).update("styllo/kiosk-exit-pin/v1").digest();
  const material = (merchantId, pin) => crypto.createHmac("sha256", pepperKey).update(`${merchantId}:${pin}`).digest("base64");

  // One verify at a time per kiosk (in-process): the lock state is read AFTER earlier tries have been recorded, so a
  // parallel burst of wrong PINs evaluates at most PIN_MAX_FAILS of them; the rest see the lock without being checked.
  const chains = new Map();
  const serialized = (kioskId, fn) => {
    const key = String(kioskId);
    const run = (chains.get(key) || Promise.resolve()).catch(() => {}).then(fn);
    chains.set(key, run);
    const cleanup = () => chains.get(key) === run && chains.delete(key);
    run.then(cleanup, cleanup);
    return run;
  };

  const locked = (kiosk) => Boolean(kiosk && kiosk.pinLockedAt);
  const lockedError = () => new ApiError(423, "exit_pin_locked", "Too many wrong PIN tries. Ask the owner to unlock this kiosk, or sign in as staff.");

  return {
    validatePinFormat,

    async status(deps, merchantId) {
      const rec = await deps.kstore.getExitPin(String(merchantId));
      return { configured: Boolean(rec), updatedAt: rec ? rec.updatedAt : null };
    },

    /** Owner only (route-enforced). Replaces any PIN and lifts every lockout of this merchant's kiosks. */
    async set(deps, { merchantId, userId, pin }) {
      validatePinFormat(pin);
      const now = deps.ctx.now();
      const hash = await hashPassword(material(String(merchantId), pin));
      await deps.kstore.setExitPin(String(merchantId), { hash, updatedAt: now, updatedBy: String(userId) });
      await deps.kstore.clearPinLocks(String(merchantId));
      return { configured: true, updatedAt: now };
    },

    async remove(deps, merchantId) {
      await deps.kstore.deleteExitPin(String(merchantId));
      return { configured: false, updatedAt: null };
    },

    /** Owner: lift the lockout of one kiosk without changing the PIN. */
    async unlock(deps, merchantId, kioskId) {
      if (!isId(kioskId)) throw E.notFound("Kiosk");
      const k = await deps.kstore.getKiosk(kioskId);
      if (!k || k.merchantId !== String(merchantId)) throw E.notFound("Kiosk");
      await deps.kstore.clearPinLocks(String(merchantId), kioskId);
      return { unlocked: true };
    },

    /**
     * Check a PIN typed on the kiosk. Resolves to true on success (failures cleared).
     * Throws 409 when no PIN is set, 423 when locked, 401 with attemptsLeft when wrong.
     */
    async verify(deps, kioskScope, body) {
      if (!isPlainObject(body) || typeof body.pin !== "string" || body.pin.length > 32) throw E.badRequest("Enter the staff PIN.");
      return serialized(kioskScope.kioskId, async () => {
        const kiosk = await deps.kstore.getKiosk(kioskScope.kioskId);
        if (!kiosk) throw E.unauthorized("This kiosk session is invalid or has ended.", "invalid_kiosk_token");
        if (locked(kiosk)) throw lockedError();
        const rec = await deps.kstore.getExitPin(kioskScope.merchantId);
        if (!rec) throw E.conflict("exit_pin_not_set", "No staff PIN is set for this store. A staff member can sign in to stop the kiosk instead.");
        const ok = PIN_RE.test(body.pin) && (await verifyPassword(material(kioskScope.merchantId, body.pin), rec.hash));
        if (ok) {
          await deps.kstore.clearPinFailures(kioskScope.kioskId);
          return true;
        }
        const now = deps.ctx.now();
        const after = await deps.kstore.recordPinFailure(kioskScope.kioskId, { now, max: C.PIN_MAX_FAILS, windowMs: C.PIN_FAIL_WINDOW_MS });
        if (after.locked) throw lockedError();
        throw new ApiError(401, "exit_pin_invalid", "That PIN is not right.", { attemptsLeft: Math.max(0, C.PIN_MAX_FAILS - after.count) });
      });
    },
  };
}

module.exports = { createExitPinService, validatePinFormat };
