const crypto = require("crypto");
const { E, ApiError } = require("../../commerce/errors");

/**
 * Sandbox payment provider. It is deterministic, offline and moves no money:
 *  - 4242 4242 4242 4242 succeeds
 *  - 4000 0000 0000 0002 is declined (card_declined)
 *  - any other number is rejected before anything happens, so real card numbers
 *    are never accepted, stored or logged.
 * Only the last four digits of a test card are ever kept.
 */
const TEST_CARDS = {
  "4242424242424242": { outcome: "succeeded", brand: "visa" },
  "4000000000000002": { outcome: "declined", code: "card_declined", brand: "visa" },
};

const digest = (s) => crypto.createHash("sha256").update(s).digest("hex");

function parseCard(card, now = new Date()) {
  if (!card || typeof card !== "object" || Array.isArray(card)) throw E.badRequest("card details are required.");
  const number = String(card.number === undefined ? "" : card.number).replace(/[\s-]/g, "");
  if (!/^\d{12,19}$/.test(number)) throw E.badRequest("Enter a test card number.");
  if (!TEST_CARDS[number]) {
    throw new ApiError(400, "invalid_test_card", "Sandbox checkout accepts test cards only (4242 4242 4242 4242 succeeds, 4000 0000 0000 0002 is declined). No real card was used.");
  }
  const month = Number(card.expMonth);
  const year = Number(card.expYear) < 100 ? 2000 + Number(card.expYear) : Number(card.expYear);
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year)) throw E.badRequest("Enter the card expiry as month and year.");
  if (year < now.getUTCFullYear() || (year === now.getUTCFullYear() && month < now.getUTCMonth() + 1)) throw E.badRequest("That test card has expired.");
  if (!/^\d{3,4}$/.test(String(card.cvc === undefined ? "" : card.cvc))) throw E.badRequest("Enter a 3 or 4 digit security code.");
  return { number, last4: number.slice(-4), ...TEST_CARDS[number] };
}

const sandboxProvider = {
  name: "sandbox",
  sandbox: true,
  parseCard,

  /** Deterministic intent: the same order and amount always give the same id. */
  createIntent({ orderId, amountPaise, currency = "INR" }) {
    const h = digest(`intent:${orderId}:${amountPaise}:${currency}`);
    const id = `pi_sandbox_${h.slice(0, 24)}`;
    return { id, clientSecret: `${id}_secret_${h.slice(24, 48)}`, amountPaise, currency, status: "requires_confirmation", provider: "sandbox", sandbox: true };
  },

  /** Confirm an intent with an already-validated test card. Pure function of the card. */
  confirm(intent, card) {
    if (card.outcome === "succeeded") return { status: "succeeded", chargeId: `ch_sandbox_${digest(`charge:${intent.id}`).slice(0, 24)}`, last4: card.last4, brand: card.brand };
    return { status: "failed", code: card.code || "card_declined", last4: card.last4, brand: card.brand };
  },

  /** Sandbox refund: returns an id, never contacts anyone. */
  refund({ intentId, amountPaise, refundKey }) {
    return { id: `re_sandbox_${digest(`refund:${intentId}:${amountPaise}:${refundKey}`).slice(0, 24)}`, amountPaise, status: "succeeded", sandbox: true };
  },
};

module.exports = { sandboxProvider, parseCard, TEST_CARDS };
