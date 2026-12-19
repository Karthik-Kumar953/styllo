import { useSyncExternalStore } from "react";
import { isUpdateAvailable, subscribeUpdate } from "./registerSW.js";

/** true when a new app version is downloaded and waiting. */
export function useUpdateAvailable() {
  return useSyncExternalStore(subscribeUpdate, isUpdateAvailable, () => false);
}
