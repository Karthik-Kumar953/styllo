import { isPinShape } from "../../kiosk/staffExit.js";

const OBVIOUS = new Set(["123456", "654321", "123123", "112233", "121212", "696969", "012345", "12345678", "87654321", "123456789", "1234567890", "0123456789"]);

/** Client-side check before sending a new staff PIN; the server re-checks everything. Returns a message or null. */
export function checkNewPin(pin, again) {
  if (!isPinShape(pin)) return "The PIN must be 6 to 10 digits.";
  if (/^(\d)\1+$/.test(pin) || OBVIOUS.has(pin)) return "That PIN is too easy to guess. Choose a less obvious one.";
  if (pin !== again) return "The two PINs don't match.";
  return null;
}
