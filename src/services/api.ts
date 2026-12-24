import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { emitAuthEvent } from './authEvents';

const DEFAULT_NATIVE_API_BASE = 'https://nova-sanjay.duckdns.org';
const TOKEN_KEY = 'nova.session';

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

/** On the web the app is served by the server itself, so paths stay relative (''). */
export function resolveApiBase(native: boolean, configured?: string): string {
  if (!native) return '';
  return (configured?.trim() || DEFAULT_NATIVE_API_BASE).replace(/\/+$/, '');
}

// Optional chaining: plain Node (unit tests) has no import.meta.env.
export const API_BASE = resolveApiBase(isNativeApp(), import.meta.env?.VITE_API_BASE as string | undefined);

let cachedToken: string | null = null;

/** Loads the saved session token once at startup (native only). */
export async function initNativeAuth(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { value } = await Preferences.get({ key: TOKEN_KEY });
    cachedToken = value || null;
  } catch {
    cachedToken = null;
  }
}

export function getSessionToken(): string | null {
  return cachedToken;
}

export async function setSessionToken(token: string | null): Promise<void> {
  cachedToken = token;
  try {
    if (token) await Preferences.set({ key: TOKEN_KEY, value: token });
    else await Preferences.remove({ key: TOKEN_KEY });
  } catch {
    // The in-memory token still works until the app is closed.
  }
}

/** Full URL for a server path (use for XHR and links; apiFetch does this itself). */
export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

/** Authorization header for the current native session, or nothing on the web. */
export function authHeaders(): Record<string, string> {
  return isNativeApp() && cachedToken ? { Authorization: `Bearer ${cachedToken}` } : {};
}

/** Only a 401 that says `signed_out` means the session is over; other 401s (wrong Google grant, etc.) keep the token. */
export function isSignedOutBody(body: unknown): boolean {
  return Boolean(body) && typeof body === 'object' && (body as { code?: unknown }).code === 'signed_out';
}

/**
 * Call when the server answered 401 to a request sent with `sentToken` (null when the caller used its own header).
 * Clears the saved token and tells the UI only if the body says the session is signed out.
 */
export function noteUnauthorized(sentToken: string | null, body: unknown): boolean {
  if (!isNativeApp() || !sentToken || sentToken !== cachedToken || !isSignedOutBody(body)) return false;
  void setSessionToken(null);
  emitAuthEvent({ type: 'signed-out' });
  return true;
}

/** fetch() for the Nova server: absolute URL and Bearer token in the native app, same-origin cookie on the web. */
export async function apiFetch(
  path: string,
  init: RequestInit = {},
  options: { auth?: boolean } = {},
): Promise<Response> {
  if (!isNativeApp()) return fetch(path, init);

  const headers = new Headers(init.headers);
  const callerAuth = headers.has('Authorization');
  const sentToken = options.auth === false || callerAuth ? null : cachedToken;
  if (sentToken) headers.set('Authorization', `Bearer ${sentToken}`);

  const res = await fetch(apiUrl(path), { ...init, headers });
  if (res.status === 401 && sentToken) {
    noteUnauthorized(sentToken, await res.clone().json().catch(() => null));
  }
  return res;
}
