import { api, createApiClient } from "../platform/apiClient.js";

const ADMIN_TOKEN_KEY = "styllo_admin_token"; // same key AdminPanel uses (sessionStorage)

export function readAdminToken() {
  try {
    return sessionStorage.getItem(ADMIN_TOKEN_KEY) || null;
  } catch {
    return null;
  }
}
export function writeAdminToken(token) {
  try {
    if (token) sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
    else sessionStorage.removeItem(ADMIN_TOKEN_KEY);
  } catch {
    /* storage unavailable: the token stays only in this page's memory */
  }
}

// A separate client so the admin token, not the signed-in user's token, is sent.
const adminClient = createApiClient({ getToken: readAdminToken });

export const fetchPlatform = (days, signal) => adminClient.get("/api/analytics/platform", { query: { days }, signal });
export const fetchMerchant = (days, storeId, signal) => api.get("/api/analytics/merchant", { query: { days, storeId }, signal });
