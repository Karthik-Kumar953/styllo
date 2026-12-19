/** Shared limits and enums for the kiosk feature. Mirrored in client/src/kiosk/constants.js. */
const MAX_SHORTLIST = 8;
const HANDOFF_TTL_MS = 10 * 60 * 1000;
const KIOSK_TTL_SECONDS = 12 * 3600;
const MAX_ACTIVE_KIOSKS_PER_MERCHANT = 20;
const MAX_ACTIVE_TRIALS_PER_KIOSK = 6;
/** Staff exit PIN: wrong tries inside the window lock that kiosk's PIN until the owner unlocks it. */
const PIN_MAX_FAILS = 5;
const PIN_FAIL_WINDOW_MS = 15 * 60 * 1000;
const TRIAL_LIST_WINDOW_MS = 24 * 3600 * 1000;

const TRIAL_STATUSES = ["pending", "ready", "collected", "unavailable", "cancelled"];
const ACTIVE_TRIAL_STATUSES = ["pending", "ready"];

/** Staff transitions: from -> allowed targets. Terminal states have none. */
const STAFF_TRANSITIONS = {
  pending: ["ready", "unavailable", "cancelled"],
  ready: ["collected", "unavailable", "cancelled"],
  collected: [],
  unavailable: [],
  cancelled: [],
};
/** The shopper at the kiosk can only withdraw a request. */
const SHOPPER_TRANSITIONS = { pending: ["cancelled"], ready: ["cancelled"] };

module.exports = {
  MAX_SHORTLIST,
  HANDOFF_TTL_MS,
  KIOSK_TTL_SECONDS,
  MAX_ACTIVE_KIOSKS_PER_MERCHANT,
  MAX_ACTIVE_TRIALS_PER_KIOSK,
  TRIAL_LIST_WINDOW_MS,
  PIN_MAX_FAILS,
  PIN_FAIL_WINDOW_MS,
  TRIAL_STATUSES,
  ACTIVE_TRIAL_STATUSES,
  STAFF_TRANSITIONS,
  SHOPPER_TRANSITIONS,
};
