// Small dependency-free Supabase client (Auth, REST, Storage).
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const STORE = 'portfolioSession';
let session = null;
try { session = JSON.parse(sessionStorage.getItem(STORE)); } catch { /* storage unavailable */ }

function setSession(s) {
  session = s && { access_token: s.access_token, refresh_token: s.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + (s.expires_in || 3600), user: s.user };
  try {
    if (session) sessionStorage.setItem(STORE, JSON.stringify(session));
    else sessionStorage.removeItem(STORE);
  } catch { /* keep in memory only */ }
}

export class ApiError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}

async function send(path, { method = 'GET', body, headers = {}, token, raw } = {}) {
  const isFile = body instanceof Blob;
  let res;
  try {
    res = await fetch(SUPABASE_URL + path, {
      method,
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token || SUPABASE_KEY}`,
        ...(body && !isFile ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body && !isFile ? JSON.stringify(body) : body,
      cache: 'no-store',
    });
  } catch {
    throw new ApiError('Cannot reach the server. Check your connection and try again.', 0);
  }
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new ApiError(e.msg || e.message || e.error_description || e.error || `Request failed (${res.status})`, res.status, e.code);
  }
  if (raw) return res.blob();
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

let refreshing = null;
async function accessToken() {
  if (!session) return null;
  if (session.expires_at - 60 > Date.now() / 1000) return session.access_token;
  refreshing ||= send('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: session.refresh_token } })
    .then(setSession)
    .catch((e) => { if (e.status >= 400 && e.status < 500 && e.status !== 429) setSession(null); throw e; })
    .finally(() => { refreshing = null; });
  await refreshing;
  return session?.access_token;
}

const call = async (path, options = {}) => send(path, { ...options, token: await accessToken() });
// Public pages always read anonymously, so visitors and the signed-in owner see the same thing.
export const publicSelect = (table, query = 'select=*') => send(`/rest/v1/${table}?${query}`);
export const publicDownload = (bucket, path) => send(`/storage/v1/object/${bucket}/${path}`, { raw: true });
export const publicUrl = (path) => `${SUPABASE_URL}/storage/v1/object/public/media/${path}`;

const returning = { Prefer: 'return=representation' };
function mustAffect(rows) {
  // RLS rejects an update or delete by matching no rows, so treat that as a failure.
  if (!rows?.length) throw new ApiError('Nothing was saved. Sign in again with the admin account.', 403);
  return rows[0];
}
export const db = {
  select: (table, query = 'select=*') => call(`/rest/v1/${table}?${query}`),
  insert: (table, row) => call(`/rest/v1/${table}`, { method: 'POST', body: row, headers: returning }).then(mustAffect),
  update: (table, filter, row) => call(`/rest/v1/${table}?${filter}`, { method: 'PATCH', body: row, headers: returning }).then(mustAffect),
  remove: (table, filter) => call(`/rest/v1/${table}?${filter}`, { method: 'DELETE', headers: returning }).then(mustAffect),
};

export const storage = {
  upload: (bucket, path, blob) => call(`/storage/v1/object/${bucket}/${path}`, { method: 'POST', body: blob, headers: { 'Content-Type': blob.type } }),
  remove: (bucket, path) => call(`/storage/v1/object/${bucket}/${path}`, { method: 'DELETE' }),
};

export const auth = {
  hasSession: () => !!session,
  email: () => session?.user?.email || '',
  async signIn(email, password) {
    setSession(await send('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } }));
  },
  async signOut() {
    try { await call('/auth/v1/logout', { method: 'POST' }); } catch { /* clear locally regardless */ }
    setSession(null);
  },
  // UI gate only. The database enforces the same rule on every request.
  async isAdmin() {
    return session ? (await db.select('admins', 'select=user_id')).length > 0 : false;
  },
};
