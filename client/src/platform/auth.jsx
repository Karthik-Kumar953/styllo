import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { api, setUnauthorizedHandler } from "./apiClient.js";
import { getToken, setToken } from "./session.js";
import { clearStoredStylistConversation } from "../stylist/stylistApi.js";

/**
 * Auth state lives in a module-level store so it is shared by every lazily
 * loaded area (shop, merchant, login) without the lead having to mount a
 * provider. <AuthProvider> is still exported and safe to nest: it only
 * triggers the one-time `me` bootstrap.
 */
let state = { token: getToken(), user: null, status: getToken() ? "loading" : "anonymous" };
const listeners = new Set();
let bootstrapped = false;

function setState(next) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}
const subscribe = (l) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const getSnapshot = () => state;

function clearSession() {
  clearStoredStylistConversation(); // forget the stylist chat (key + best-effort DELETE) while the token still authorises it
  setToken(null);
  setState({ token: null, user: null, status: "anonymous" });
}

setUnauthorizedHandler(() => {
  if (state.token) clearSession();
});

function applySession({ token, user }) {
  setToken(token);
  setState({ token, user, status: "authenticated" });
  return user;
}

async function bootstrap() {
  if (bootstrapped) return;
  bootstrapped = true;
  if (!getToken()) {
    setState({ status: "anonymous" });
    return;
  }
  try {
    const data = await api.get("/api/auth/me");
    setState({ user: data?.user ?? data, status: "authenticated", token: getToken() });
  } catch (err) {
    // Only a rejected token ends the session; a network blip keeps it.
    if (err?.status === 401 || err?.status === 403) clearSession();
    else setState({ status: "error" });
  }
}

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  useEffect(() => {
    bootstrap();
  }, []);
  return <AuthContext.Provider value={true}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  useContext(AuthContext); // keeps the provider relationship explicit
  useEffect(() => {
    bootstrap();
  }, []);

  const login = useCallback(async (email, password) => {
    const data = await api.post("/api/auth/login", { email, password }, { auth: false });
    return applySession(data);
  }, []);

  const register = useCallback(async (payload) => {
    const data = await api.post("/api/auth/register", payload, { auth: false });
    return applySession(data);
  }, []);

  const logout = useCallback(() => clearSession(), []);

  const retryMe = useCallback(() => {
    bootstrapped = false;
    setState({ status: "loading" });
    bootstrap();
  }, []);

  return useMemo(
    () => ({
      user: snap.user,
      token: snap.token,
      role: snap.user?.role ?? null,
      status: snap.status,
      loading: snap.status === "loading",
      isAuthenticated: snap.status === "authenticated" && Boolean(snap.user),
      login,
      register,
      logout,
      retryMe,
    }),
    [snap, login, register, logout, retryMe],
  );
}

export const MERCHANT_ROLES = ["merchant_owner", "merchant_staff"];
