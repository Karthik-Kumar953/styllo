import { forwardRef } from "react";
import { MirrorButton } from "../mirror/ui.jsx";

/** Large touch target (at least 56px tall) for a shared standing screen. */
export const BigButton = forwardRef(function BigButton({ className = "", ...props }, ref) {
  return <MirrorButton ref={ref} className={`min-h-14 px-6 text-base ${className}`} {...props} />;
});

export const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300";

/** Plain-language notice copy for one-shot reducer notices. */
export function noticeText(notice) {
  switch (notice?.kind) {
    case "shortlist_full":
      return "Your shortlist is full (8 items). Remove one to add another.";
    case "compare_full":
      return "You can compare up to 4 items at a time.";
    case "timeout":
      return "This session was cleared after a period of inactivity. Nothing was saved.";
    case "ended":
      return "Session ended. Your shortlist and scans were cleared. Nothing was saved.";
    default:
      return "";
  }
}

export function statusLabel(status) {
  return { pending: "Waiting for staff", ready: "Ready for you", collected: "Collected", unavailable: "Not available", cancelled: "Cancelled" }[status] || status;
}

export function money(value, currency = "INR") {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: value % 1 ? 2 : 0 }).format(value);
  } catch {
    return String(value);
  }
}

export function toShortlistItem(product, variantId) {
  return { productId: product.productId, name: product.name, image: product.image, priceFrom: product.priceFrom, currency: product.currency, variantId };
}
