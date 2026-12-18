// Account + sync client (Android). Tokens live in SecureStore (Keystore-backed),
// never in plain storage. Guest mode needs no account; guest saved places are
// kept locally and merged into the account on first login.
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Place } from './navigation';

export interface AuthUser { id: string; email: string; displayName: string }
interface Tokens { accessToken: string; refreshToken: string; user: AuthUser }

export interface SyncedTrip {
  id: string; name: string; distanceMeters: number; durationSeconds: number;
  geometry: [number, number][]; createdAt: string;
}

const TOKEN_KEY = 'roadmate.auth';
const LOCAL_SAVED_KEY = 'roadmate.saved';
let tokens: Tokens | null = null;
let apiUrl = '';

export function configureAuth(url: string) { apiUrl = url.replace(/\/$/, ''); }
export const apiConfigured = () => Boolean(apiUrl);
export const currentUser = (): AuthUser | null => tokens?.user ?? null;

async function store(next: Tokens | null) {
  tokens = next;
  if (next) await SecureStore.setItemAsync(TOKEN_KEY, JSON.stringify(next));
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}

async function raw(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${apiUrl}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
}

async function refreshTokens(): Promise<boolean> {
  if (!tokens) return false;
  const res = await raw('/v1/auth/refresh', {
    method: 'POST', body: JSON.stringify({ refreshToken: tokens.refreshToken }),
  });
  if (!res.ok) { await store(null); return false; }
  const data = await res.json();
  await store({ ...tokens, accessToken: data.accessToken, refreshToken: data.refreshToken });
  return true;
}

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
  if (!apiUrl) throw new Error('Chưa cấu hình máy chủ ROADMate (extra.apiUrl)');
  const res = await raw(path, { method: 'POST', body: JSON.stringify(payload) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error === 'invalid_credentials' ? 'Sai email hoặc mật khẩu'
      : data.error === 'email_taken' ? 'Email đã được đăng ký'
      : 'Không đăng nhập được, thử lại sau');
  }
  await store({ accessToken: data.accessToken, refreshToken: data.refreshToken, user: data.user });
  return data.user;
}

export const login = (email: string, password: string) =>
  authCall('/v1/auth/login', { email, password });
export const register = (email: string, password: string, displayName: string) =>
  authCall('/v1/auth/register', { email, password, displayName });

export async function logout(): Promise<void> {
  if (tokens && apiUrl) {
    try {
      await raw('/v1/auth/logout', {
        method: 'POST', body: JSON.stringify({ refreshToken: tokens.refreshToken }),
      });
    } catch { /* local logout proceeds regardless */ }
  }
  await store(null);
}

export async function restoreSession(): Promise<AuthUser | null> {
  try {
    const saved = await SecureStore.getItemAsync(TOKEN_KEY);
    tokens = saved ? JSON.parse(saved) : null;
  } catch { tokens = null; }
  if (!tokens || !apiUrl) return null;
  const res = await apiFetch('/v1/auth/me');
  if (!res.ok) { await store(null); return null; }
  const { user } = await res.json();
  await store({ ...tokens, user });
  return user;
}

// ---------- Local (guest) saved places ----------
export async function loadLocalSaved(): Promise<Place[]> {
  try { return JSON.parse((await AsyncStorage.getItem(LOCAL_SAVED_KEY)) || '[]'); }
  catch { return []; }
}
export async function saveLocalSaved(places: Place[]): Promise<void> {
  await AsyncStorage.setItem(LOCAL_SAVED_KEY, JSON.stringify(places));
}

// ---------- Sync ----------
const placeKey = (p: Place) =>
  `${p.name.toLowerCase()}|${p.location.lat.toFixed(5)}|${p.location.lng.toFixed(5)}`;

export async function syncSavedPlaces(local: Place[]): Promise<Place[]> {
  const res = await apiFetch('/v1/saved-places');
  if (!res.ok) throw new Error('Đồng bộ địa điểm thất bại');
  const server: Place[] = (await res.json()).places.map((p: any) => ({
    id: p.id, name: p.name, address: p.address, location: p.location,
  }));
  const known = new Set(server.map(placeKey));
  for (const p of local) {
    if (known.has(placeKey(p))) continue;
    const created = await apiFetch('/v1/saved-places', {
      method: 'POST',
      body: JSON.stringify({ name: p.name, address: p.address, location: p.location }),
    });
    if (created.ok) server.unshift({ ...p, id: (await created.json()).id });
  }
  await saveLocalSaved(server);
  return server;
}

export async function deleteSavedPlace(id: string): Promise<void> {
  await apiFetch(`/v1/saved-places/${id}`, { method: 'DELETE' });
}

export async function fetchTrips(): Promise<SyncedTrip[]> {
  const res = await apiFetch('/v1/trips');
  if (!res.ok) throw new Error('Tải chuyến đi thất bại');
  return (await res.json()).trips.map((t: any) => ({
    id: t.id, name: t.name, distanceMeters: t.distanceMeters ?? 0,
    durationSeconds: t.durationSeconds ?? 0, geometry: t.geometry ?? [],
    createdAt: t.createdAt,
  }));
}

export async function pushTrip(trip: Omit<SyncedTrip, 'id' | 'createdAt'>, vehicle: string): Promise<void> {
  await apiFetch('/v1/trips', {
    method: 'POST',
    body: JSON.stringify({ ...trip, vehicle, geometry: trip.geometry.slice(0, 20000) }),
  });
}

export async function deleteTrip(id: string): Promise<void> {
  await apiFetch(`/v1/trips/${id}`, { method: 'DELETE' });
}
