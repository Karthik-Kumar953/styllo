/** Trial-room request statuses and what staff may do next. Mirrors the server's STAFF_TRANSITIONS. */
export const TRIAL_STATUSES = ["pending", "ready", "collected", "unavailable", "cancelled"];
export const ACTIVE_STATUSES = ["pending", "ready"];

const NEXT = {
  pending: [
    { status: "ready", label: "Mark ready", variant: "primary" },
    { status: "unavailable", label: "Not available", variant: "secondary" },
    { status: "cancelled", label: "Cancel", variant: "ghost" },
  ],
  ready: [
    { status: "collected", label: "Collected", variant: "primary" },
    { status: "unavailable", label: "Not available", variant: "secondary" },
    { status: "cancelled", label: "Cancel", variant: "ghost" },
  ],
};

/** Allowed next actions; terminal states have none. */
export const nextTrialActions = (status) => NEXT[status] || [];

/** Minutes a request has been waiting, from server timestamps. Never negative. */
export function waitingMinutes(createdAt, now = Date.now()) {
  const t = new Date(createdAt).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((now - t) / 60000));
}

/** Pending requests newer than `seenIds` (for the "new request" announcement). */
export function newPendingIds(items, seen) {
  return items.filter((r) => r.status === "pending" && !seen.has(r._id)).map((r) => r._id);
}

export const FILTERS = [
  { id: "active", label: "Open", statuses: "pending,ready" },
  { id: "all", label: "Last 24 hours", statuses: undefined },
  { id: "collected", label: "Collected", statuses: "collected" },
  { id: "closed", label: "Unavailable / cancelled", statuses: "unavailable,cancelled" },
];
