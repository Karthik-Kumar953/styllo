export const REASONS = [
  { value: "stock_in", label: "Stock in (received)", sign: 1 },
  { value: "stock_out", label: "Stock out", sign: -1 },
  { value: "return", label: "Customer return", sign: 1 },
  { value: "damaged", label: "Damaged or lost", sign: -1 },
  { value: "transfer_in", label: "Transfer in", sign: 1 },
  { value: "transfer_out", label: "Transfer out", sign: -1 },
  { value: "adjustment", label: "Manual adjustment", sign: 0 },
];

/**
 * Turn the form into a signed delta. Never allows stock below zero.
 * @returns {{ delta: number } | { error: string }}
 */
export function buildDelta({ reason, direction, qty, onHand = 0, reserved = 0 }) {
  const text = String(qty ?? "").trim();
  if (!/^\d+$/.test(text)) return { error: "Enter a whole number of units." };
  const n = Number(text);
  if (n < 1) return { error: "Quantity must be at least 1." };
  if (n > 100000) return { error: "That quantity is too large." };
  const def = REASONS.find((r) => r.value === reason);
  if (!def) return { error: "Choose a reason." };
  const sign = def.sign || (direction === "down" ? -1 : 1);
  const delta = sign * n;
  if (onHand + delta < 0) return { error: `Only ${onHand} on hand. Stock can't go below zero.` };
  if (delta < 0 && onHand + delta < reserved) {
    return { error: `${reserved} units are reserved for shoppers, so you can remove at most ${Math.max(0, onHand - reserved)}.` };
  }
  return { delta };
}
