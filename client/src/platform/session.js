/** Token storage. sessionStorage only: the token disappears with the tab. */
const TOKEN_KEY = "styllo.auth.token";

function store() {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch {
    return null;
  }
}

export function getToken() {
  try {
    return store()?.getItem(TOKEN_KEY) || null;
  } catch {
    return null;
  }
}

export function setToken(token) {
  try {
    if (token) store()?.setItem(TOKEN_KEY, token);
    else store()?.removeItem(TOKEN_KEY);
  } catch {
    /* storage unavailable (private mode): session simply won't persist */
  }
}
