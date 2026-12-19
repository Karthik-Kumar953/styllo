/**
 * Idle-timeout arithmetic for shared screens (MIR-09). Pure so it can be
 * unit-tested; useIdleTimeout supplies wall-clock time, which keeps counting
 * while the tab is in the background.
 */

export const IDLE_TIMEOUT_MS = 120_000; // clear the session after 2 minutes idle
export const IDLE_WARNING_MS = 15_000; // warn during the last 15 seconds

export function idleStatus(now, deadline, warningMs = IDLE_WARNING_MS) {
  const remainingMs = deadline - now;
  if (remainingMs <= 0) return { state: "expired", seconds: 0 };
  const seconds = Math.ceil(remainingMs / 1000);
  if (remainingMs <= warningMs) return { state: "warning", seconds };
  return { state: "active", seconds };
}
