/**
 * Decides whether a service-worker `controllerchange` should reload the page.
 *
 * On the very first install the worker calls clients.claim(), which fires
 * `controllerchange` on a page that had NO controller. Reloading then would
 * needlessly restart the first session (losing form input, camera state...).
 * We reload only when
 *   - a controller already existed when we registered (an updated worker took over), or
 *   - the user asked for the update via applyUpdate().
 * and never more than once.
 *
 * @param {{ hadController: boolean, isUpdateRequested: () => boolean, reload: () => void }} opts
 * @returns {() => boolean} handler; returns true when it triggered the reload
 */
export function createControllerChangeHandler({ hadController, isUpdateRequested, reload }) {
  let reloaded = false;
  return function onControllerChange() {
    if (reloaded) return false;
    if (!hadController && !isUpdateRequested()) return false;
    reloaded = true;
    reload();
    return true;
  };
}
