/**
 * Stylist API client. Sends only typed/edited text (never audio) plus optional
 * context. The conversation id is remembered in sessionStorage ({ id, savedAt } only,
 * see stylistStorage.js) so a refresh can resume it; nothing else is stored.
 *
 * Identity: a signed-in shopper's token (if any) lets the server bind the
 * conversation to the account; otherwise a random client id does, so nobody else can
 * resume it. The client id is kept in sessionStorage for the tab session so a refresh
 * stays the same anonymous owner (it carries no personal data). It is a bearer secret, so it is sent in
 * the JSON body of the chat POST and in the X-Styllo-Client header of GET / DELETE, never in a URL. Clear
 * conversation and sign-out rotate it.
 */
import { getToken } from "../platform/session.js";
import { makeClientId } from "./stylistState.js";
import { conversationUrl, ownerHeaders } from "./stylistRequest.js";
import { createClientIdStore, forgetStoredConversation } from "./stylistStorage.js";

const API_BASE = import.meta.env.VITE_API_URL || "";
// Lazy: nothing is created or written to sessionStorage until the stylist first needs an id (chat send).
const clientIds = createClientIdStore({ makeId: makeClientId });

export class StylistError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "StylistError";
    this.code = code;
  }
}

async function readJson(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/** Chat POST: the client id (created on first use) is in the body; Authorization when signed in. */
function chatHeaders() {
  return ownerHeaders({ token: getToken(), json: true });
}

/** GET / DELETE: ownership by token and/or the existing client id header. Never creates an id. */
function ownerOnlyHeaders() {
  return ownerHeaders({ token: getToken(), clientId: clientIds.peek() });
}

export async function sendChat({ conversationId, clientMessageId, message, language, context, scope, answer, signal }) {
  let res;
  try {
    res = await fetch(`${API_BASE}/api/stylist/chat`, {
      method: "POST",
      headers: chatHeaders(),
      body: JSON.stringify({ conversationId, clientMessageId, clientId: clientIds.get(), message, language, context, scope, answer }),
      signal,
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new StylistError("network", "network");
  }
  const body = await readJson(res);
  if (!res.ok || !body?.success) {
    throw new StylistError(body?.error?.code || `http_${res.status}`, body?.error?.message || "request_failed");
  }
  return body.data;
}

export async function clearConversation(conversationId) {
  if (!conversationId) return;
  try {
    // DELETE has no body: ownership is proven with the verified token (signed in) or the X-Styllo-Client header.
    // The headers are built synchronously, before the caller drops the token or rotates the id.
    const headers = ownerOnlyHeaders();
    if (!headers.Authorization && !headers["X-Styllo-Client"]) return; // nothing could authorise it
    await fetch(conversationUrl(API_BASE, conversationId), { method: "DELETE", headers });
  } catch {
    /* the server forgets idle conversations after 30 minutes anyway */
  }
}

/**
 * Resume a stored conversation. Resolves to the parsed body, or null for anything that is not a
 * usable { found: true } (404, other HTTP errors, network failure, malformed JSON). Aborting rethrows.
 */
export async function fetchConversation(conversationId, signal) {
  if (!conversationId) return null;
  let res;
  try {
    res = await fetch(conversationUrl(API_BASE, conversationId), { method: "GET", headers: ownerOnlyHeaders(), signal });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    return null;
  }
  if (!res.ok) return null;
  return readJson(res);
}

/**
 * Forget the stored conversation: remove the sessionStorage entry now and ask the server to delete it
 * (best effort). Call BEFORE the auth token is dropped on sign-out so the DELETE is still authorised;
 * the request is started synchronously. Never throws.
 */
export function clearStoredStylistConversation({ conversationId } = {}) {
  const done = forgetStoredConversation({ conversationId, deleteFn: clearConversation }).then(() => undefined);
  // The DELETE requests above were built synchronously with the old id. Rotate now so anything left behind on
  // the server can no longer be reached from this device, and the next request uses a fresh anonymous id.
  clientIds.rotate();
  return done;
}
