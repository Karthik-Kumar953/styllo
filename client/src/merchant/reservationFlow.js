/** Merchant reservation workflow: confirmed -> ready -> collected, or cancelled. */
const TERMINAL = ["collected", "cancelled", "expired"];

export function nextActions(status) {
  if (TERMINAL.includes(status)) return [];
  if (status === "ready") return [{ status: "collected", label: "Mark collected" }, { status: "cancelled", label: "Cancel" }];
  if (status === "confirmed") return [{ status: "ready", label: "Mark ready" }, { status: "cancelled", label: "Cancel" }];
  // any initial hold (e.g. "held", "pending", "reserved")
  return [{ status: "confirmed", label: "Confirm" }, { status: "cancelled", label: "Cancel" }];
}
