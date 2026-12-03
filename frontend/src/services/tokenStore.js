const storageKey = "shopwise.accessToken";

function readStoredToken() {
  try {
    return globalThis.sessionStorage?.getItem(storageKey) || null;
  } catch {
    return null;
  }
}

let accessToken = readStoredToken();

export function getAccessToken() {
  return accessToken;
}

export function setAccessToken(token) {
  accessToken = token;
  try {
    if (token) {
      globalThis.sessionStorage?.setItem(storageKey, token);
    } else {
      globalThis.sessionStorage?.removeItem(storageKey);
    }
  } catch {
    // Keep the in-memory token usable if browser storage is unavailable.
  }
}

export function clearAccessToken() {
  const hadToken = Boolean(accessToken);
  accessToken = null;
  try {
    globalThis.sessionStorage?.removeItem(storageKey);
  } catch {
    // Session storage is optional; the in-memory session is still cleared.
  }
  return hadToken;
}
