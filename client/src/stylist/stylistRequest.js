/**
 * Pure request builders for the stylist API (no fetch, no storage, no import.meta) so the security-relevant
 * shape can be tested: the anonymous client id is a bearer secret, so it travels in a header (or the JSON
 * body of the chat POST), never in a URL where proxies, CDNs and access logs would record it.
 */
export const CLIENT_HEADER = "X-Styllo-Client";

export function conversationUrl(base, conversationId) {
  return `${base || ""}/api/stylist/conversations/${encodeURIComponent(conversationId)}`;
}

/** Headers for a stylist request: Authorization when signed in, X-Styllo-Client when an anonymous id exists. */
export function ownerHeaders({ token, clientId, json = false } = {}) {
  const h = {};
  if (json) h["Content-Type"] = "application/json";
  if (token) h.Authorization = `Bearer ${token}`;
  if (clientId) h[CLIENT_HEADER] = clientId;
  return h;
}
