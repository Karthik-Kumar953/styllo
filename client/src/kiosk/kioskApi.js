import { api as staffApi, createApiClient } from "../platform/apiClient.js";
import { clearDevice, getDevice } from "./kioskDevice.js";

/** Kiosk-device client: only ever sends the scoped kiosk token. A 401 un-pairs the device. */
const kiosk = createApiClient({ getToken: () => getDevice()?.token || null, onUnauthorized: () => clearDevice() });

const B = "/api/kiosk";

export const kioskApi = {
  context: (signal) => kiosk.get(`${B}/context`, { signal }),
  catalog: (query, signal) => kiosk.get(`${B}/catalog`, { query, signal }),
  lookup: (code, signal) => kiosk.get(`${B}/lookup`, { query: { code }, signal }),
  listRequests: (signal) => kiosk.get(`${B}/trial-requests`, { signal }),
  createRequest: (productId, variantId) => kiosk.post(`${B}/trial-requests`, { productId, variantId }),
  cancelRequest: (id) => kiosk.delete(`${B}/trial-requests/${encodeURIComponent(id)}`),
  createHandoff: (items) => kiosk.post(`${B}/handoffs`, { items }),
  event: (type, productId) => kiosk.post(`${B}/events`, { type, productId }),
  reset: () => kiosk.post(`${B}/reset`, {}),
  /** Staff exit with the owner-provisioned PIN. The server verifies it, limits tries and ends the kiosk. */
  exit: (pin) => kiosk.post(`${B}/exit`, { pin }),
};

/**
 * Staff re-authentication path: sign in with a merchant account, stop THIS kiosk, and drop the staff
 * token again. The token lives only in this closure; it is never saved on the shared device.
 */
export async function staffSignInAndStop(email, password, kioskId) {
  const session = await staffApi.post("/api/auth/login", { email, password }, { auth: false });
  const once = createApiClient({ getToken: () => session.token });
  return once.delete(`${B}/staff/sessions/${encodeURIComponent(kioskId)}`);
}

/** Public: the phone redeems a code. Never sends an Authorization header. */
export const redeemHandoff = (token) => kiosk.post(`${B}/handoffs/redeem`, { token }, { auth: false });

/** Staff (merchant user token). */
export const staffKioskApi = {
  start: (storeId, label) => staffApi.post(`${B}/staff/sessions`, { storeId, label: label || undefined }),
  sessions: (signal) => staffApi.get(`${B}/staff/sessions`, { signal }),
  endSession: (id) => staffApi.delete(`${B}/staff/sessions/${encodeURIComponent(id)}`),
  unlockSession: (id) => staffApi.post(`${B}/staff/sessions/${encodeURIComponent(id)}/unlock`, {}),
  exitPinStatus: (signal) => staffApi.get(`${B}/staff/exit-pin`, { signal }),
  setExitPin: (pin) => staffApi.put(`${B}/staff/exit-pin`, { pin }),
  clearExitPin: () => staffApi.delete(`${B}/staff/exit-pin`),
  trialRequests: (query, signal) => staffApi.get(`${B}/staff/trial-requests`, { query, signal }),
  setTrialStatus: (id, status, note) => staffApi.patch(`${B}/staff/trial-requests/${encodeURIComponent(id)}`, { status, note: note || undefined }),
};
