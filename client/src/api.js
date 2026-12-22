const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';
const CACHE_KEY = 'krikbuzz_offline_snapshot_v1';

export function getStoredAuth() {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const userRaw = localStorage.getItem(USER_KEY);
    const user = userRaw ? JSON.parse(userRaw) : null;
    return { token, user };
  } catch {
    return { token: null, user: null };
  }
}

export function saveAuth(token, user) {
  try {
    if (token && user) {
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(USER_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    }
  } catch {}
}

export function saveOfflineSnapshot(snapshot) {
  try {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({
        ...snapshot,
        cachedAt: new Date().toISOString(),
      })
    );
  } catch {}
}

export function loadOfflineSnapshot() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function apiRequest(path, { method = 'GET', body, token } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = { error: res.statusText || 'Unexpected server response' };
  }

  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

export function buildWsUrl(matchId, sinceSeq) {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.host;
  const params = new URLSearchParams({ matchId });
  if (sinceSeq != null && Number.isFinite(Number(sinceSeq))) {
    params.set('since', String(sinceSeq));
  }
  return `${protocol}//${host}/ws?${params.toString()}`;
}
