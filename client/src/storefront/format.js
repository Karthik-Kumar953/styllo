/** Money is integer paise everywhere in the storefront API. */
export function formatPaise(paise, currency = "INR") {
  if (typeof paise !== "number" || !Number.isFinite(paise)) return "—";
  const rupees = paise / 100;
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency, minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(rupees);
  } catch {
    return `₹${rupees.toFixed(2)}`;
  }
}

export function formatDate(value) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

export const SANDBOX_LABEL = "Sandbox — no real payments";

export const STATUS_LABEL = {
  pending_payment: "Awaiting payment",
  paid: "Paid",
  packed: "Packed",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

/** Group "4242424242424242" as "4242 4242 4242 4242" while typing. */
export function groupCardNumber(value) {
  return String(value || "").replace(/\D/g, "").slice(0, 19).replace(/(.{4})/g, "$1 ").trim();
}
