import "./installState.js"; // start listening for beforeinstallprompt immediately
import { createControllerChangeHandler } from "./controllerReload.js";

export const UPDATE_EVENT = "styllo:sw-update";
const UPDATE_CHECK_MS = 60 * 60 * 1000;

let waitingWorker = null;
let updateRequested = false;
const updateListeners = new Set();

function notifyUpdate(worker) {
  waitingWorker = worker;
  for (const fn of updateListeners) fn(true);
  window.dispatchEvent(new CustomEvent(UPDATE_EVENT, { detail: { waiting: true } }));
}

/**
 * On a first visit the worker takes control after the route's lazy chunks have already loaded, so it
 * never saw them. Tell it which hashed assets this page loaded so an offline reload still works.
 */
export function collectLoadedAssetUrls() {
  try {
    return performance
      .getEntriesByType("resource")
      .map((e) => e.name)
      .filter((u) => u.startsWith(window.location.origin + "/assets/"));
  } catch {
    return [];
  }
}

function warmAssetCache(worker) {
  const urls = collectLoadedAssetUrls();
  if (worker && urls.length) worker.postMessage({ type: "CACHE_ASSETS", urls });
}

export function isUpdateAvailable() {
  return waitingWorker !== null;
}

export function subscribeUpdate(fn) {
  updateListeners.add(fn);
  return () => updateListeners.delete(fn);
}

/** Activates the waiting worker; the page reloads once when it takes control. */
export function applyUpdate() {
  if (!waitingWorker) return false;
  updateRequested = true;
  waitingWorker.postMessage({ type: "SKIP_WAITING" });
  return true;
}

/**
 * Registers /sw.js. Production builds only, and only where service workers
 * exist. Never throws; resolves to the registration or null.
 */
export async function registerServiceWorker() {
  if (!import.meta.env.PROD) return null;
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return null;

  // Captured before registering: a first install gains a controller via clients.claim()
  // and must not trigger a reload.
  const hadController = !!navigator.serviceWorker.controller;

  const register = async () => {
    try {
      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });

      const watch = (worker) => {
        worker.addEventListener("statechange", () => {
          // A controller exists only on updates, not on the very first install.
          if (worker.state === "installed" && navigator.serviceWorker.controller) notifyUpdate(worker);
        });
      };
      if (registration.waiting && navigator.serviceWorker.controller) notifyUpdate(registration.waiting);
      if (registration.installing) watch(registration.installing);
      registration.addEventListener("updatefound", () => {
        if (registration.installing) watch(registration.installing);
      });

      navigator.serviceWorker.addEventListener(
        "controllerchange",
        createControllerChangeHandler({
          hadController,
          isUpdateRequested: () => updateRequested,
          reload: () => window.location.reload(),
        }),
      );

      let lastCheck = Date.now();
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "visible" || Date.now() - lastCheck < UPDATE_CHECK_MS) return;
        lastCheck = Date.now();
        registration.update().catch(() => {});
      });
      if (!hadController) navigator.serviceWorker.ready.then((reg) => warmAssetCache(reg.active)).catch(() => {});
      return registration;
    } catch {
      return null;
    }
  };

  if (document.readyState === "complete") return register();
  return new Promise((resolve) => window.addEventListener("load", () => resolve(register()), { once: true }));
}
