// Account + sync client (Web). Tokens: short-lived access (15 min) +
// rotating refresh, stored in localStorage. That is convenient but readable
// by any script on the origin — keep the app free of third-party scripts;
// Android uses SecureStore instead. Guest mode needs no account.
import type { Place } from '@roadmate/shared';
import { CONFIG } from './services';

export interface AuthUser { id: string; email: string; displayName: string }
interface Tokens { accessToken: string; refreshToken: string; user: AuthUser }

const KEY = 'roadmate.auth';
let tokens: Tokens | null = (() => {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
})();

export const currentUser = (): AuthUser | null => tokens?.user ?? null;
export const apiConfigured = () => Boolean(CONFIG.apiUrl);

function store(next: Tokens | null) {
  tokens = next;
  if (next) localStorage.setItem(KEY, JSON.stringify(next));
  else localStorage.removeItem(KEY);
}

async function raw(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${CONFIG.apiUrl}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
}

async function refreshTokens(): Promise<boolean> {
  if (!tokens) return false;
  const res = await raw('/v1/auth/refresh', {
    method: 'POST', body: JSON.stringify({ refreshToken: tokens.refreshToken }),
  });
  if (!res.ok) { store(null); return false; }
  const data = await res.json();
  store({ ...tokens, accessToken: data.accessToken, refreshToken: data.refreshToken });
  return true;
}

/** Authenticated fetch with one automatic refresh-and-retry on 401. */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const withAuth = () => raw(path, {
    ...init,
    headers: { ...(init.headers || {}), Authorization: `Bearer ${tokens?.accessToken ?? ''}` },
  });
  let res = await withAuth();
  if (res.status === 401 && (await refreshTokens())) res = await withAuth();
  return res;
}

async function authCall(path: string, payload: unknown): Promise<AuthUser> {
  if (!CONFIG.apiUrl) throw new Error('Chưa cấu hình máy chủ ROADMate (VITE_API_URL)');
  const res = await raw(path, { method: 'POST', body: JSON.stringify(payload) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error === 'invalid_credentials' ? 'Sai email hoặc mật khẩu'
      : data.error === 'email_taken' ? 'Email đã được đăng ký'
      : 'Không đăng nhập được, thử lại sau');
  }
  store({ accessToken: data.accessToken, refreshToken: data.refreshToken, user: data.user });
  return data.user;
}

export const login = (email: string, password: string) =>
  authCall('/v1/auth/login', { email, password });
export const register = (email: string, password: string, displayName: string) =>
  authCall('/v1/auth/register', { email, password, displayName });

export async function logout(): Promise<void> {
  if (tokens && CONFIG.apiUrl) {
    try {
      await raw('/v1/auth/logout', {
        method: 'POST', body: JSON.stringify({ refreshToken: tokens.refreshToken }),
      });
    } catch { /* local logout proceeds regardless */ }
  }
  store(null);
}

export async function restoreSession(): Promise<AuthUser | null> {
  if (!tokens || !CONFIG.apiUrl) return null;
  const res = await apiFetch('/v1/auth/me');
  if (!res.ok) { store(null); return null; }
  const { user } = await res.json();
  store({ ...tokens, user });
  return user;
}

// ---------- Sync: saved places ----------
const placeKey = (p: { name: string; location: { lat: number; lng: number } }) =>
  `${p.name.toLowerCase()}|${p.location.lat.toFixed(5)}|${p.location.lng.toFixed(5)}`;

export async function syncSavedPlaces(local: Place[]): Promise<Place[]> {
  const res = await apiFetch('/v1/saved-places');
  if (!res.ok) throw new Error('Đồng bộ địa điểm thất bại');
  const server: Place[] = (await res.json()).places.map((p: any) => ({
    id: p.id, name: p.name, address: p.address, category: p.category,
    location: p.location, source: 'saved' as const,
  }));
  const known = new Set(server.map(placeKey));
  for (const p of local) {
    if (known.has(placeKey(p))) continue;
    const created = await apiFetch('/v1/saved-places', {
      method: 'POST',
      body: JSON.stringify({ name: p.name, address: p.address, category: p.category, location: p.location }),
    });
    if (created.ok) {
      const c = await created.json();
      server.unshift({ ...p, id: c.id, source: 'saved' });
    }
  }
  return server;
}

export async function deleteSavedPlace(id: string): Promise<void> {
  await apiFetch(`/v1/saved-places/${id}`, { method: 'DELETE' });
}

// ---------- Sync: trips ----------
export interface SyncedTrip {
  id: string; name: string; distanceMeters: number; durationSeconds: number;
  geometry: [number, number][]; createdAt: string;
}
const tripKey = (t: SyncedTrip) => `${t.name.toLowerCase()}|${Math.round(t.distanceMeters)}`;

export async function syncTrips(local: SyncedTrip[], vehicle: string): Promise<SyncedTrip[]> {
  const res = await apiFetch('/v1/trips');
  if (!res.ok) throw new Error('Đồng bộ chuyến đi thất bại');
  const server: SyncedTrip[] = (await res.json()).trips.map((t: any) => ({
    id: t.id, name: t.name, distanceMeters: t.distanceMeters ?? 0,
    durationSeconds: t.durationSeconds ?? 0, geometry: t.geometry ?? [],
    createdAt: t.createdAt,
  }));
  const known = new Set(server.map(tripKey));
  for (const t of local) {
    if (known.has(tripKey(t))) continue;
    const created = await apiFetch('/v1/trips', {
      method: 'POST',
      body: JSON.stringify({
        name: t.name, vehicle, distanceMeters: t.distanceMeters,
        durationSeconds: t.durationSeconds, geometry: t.geometry.slice(0, 20000),
      }),
    });
    if (created.ok) server.unshift({ ...t, id: (await created.json()).id });
  }
  return server;
}

export async function deleteTrip(id: string): Promise<void> {
  await apiFetch(`/v1/trips/${id}`, { method: 'DELETE' });
}
