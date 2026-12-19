import { useEffect, useState, useSyncExternalStore } from "react";
import { studioStore } from "./studioStore.js";
import { fetchMirrorCapabilities } from "../generationApi.js";

export function useStudio() {
  return useSyncExternalStore(studioStore.subscribe, studioStore.getState, studioStore.getState);
}

/**
 * Per-category availability for the active provider, from GET /capabilities.
 * If the request fails the studio still works from its built-in list and the
 * server remains the final judge.
 */
export function useCapabilities() {
  const [caps, setCaps] = useState({ status: "loading", byId: {} });
  useEffect(() => {
    const controller = new AbortController();
    fetchMirrorCapabilities(controller.signal).then(
      (body) => setCaps({ status: "ready", byId: Object.fromEntries((body.categories || []).map((c) => [c.id, c])), providerName: body.providerName }),
      () => {
        if (!controller.signal.aborted) setCaps({ status: "error", byId: {} });
      },
    );
    return () => controller.abort();
  }, []);
  return caps;
}
