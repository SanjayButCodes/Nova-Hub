import { Browser } from '@capacitor/browser';
import { Preferences } from '@capacitor/preferences';
import { parseAuthDeepLink } from '../native/deepLink';
import {
  challengeFromVerifier,
  generateVerifier,
  isPendingFresh,
  parsePending,
  type PendingPkce,
} from '../native/pkce';
import type { SessionInfo } from '../types/hub';
import { authErrorMessage } from '../utils/today';
import { API_BASE, apiFetch, getSessionToken, isNativeApp, setSessionToken } from './api';
import { emitAuthEvent } from './authEvents';

export { parseAuthDeepLink } from '../native/deepLink';
export { AUTH_EVENT, emitAuthEvent } from './authEvents';
export type { AuthEventDetail } from './authEvents';

const PKCE_KEY = 'nova.pkce';

const SIGNED_OUT: SessionInfo = {
  user: null,
  googleLinked: false,
  googleConfigured: false,
  demo: false,
  aiBriefing: false,
};

export async function fetchSession(): Promise<SessionInfo> {
  const sentToken = getSessionToken();
  try {
    const res = await apiFetch('/api/auth/me');
    if (!res.ok) return SIGNED_OUT;
    const session = (await res.json()) as SessionInfo;
    // The server did not accept the saved token, so keeping it only hides the sign-in screen.
    if (isNativeApp() && sentToken && !session.user && getSessionToken() === sentToken) {
      await setSessionToken(null);
    }
    return session;
  } catch {
    return SIGNED_OUT;
  }
}

// The app process can be killed while the Custom Tab is open, so the verifier is also kept on disk.
let pendingPkce: PendingPkce | null = null;
let pkceQueue: Promise<unknown> = Promise.resolve();

async function savePendingPkce(entry: PendingPkce): Promise<void> {
  pendingPkce = entry;
  try {
    await Preferences.set({ key: PKCE_KEY, value: JSON.stringify(entry) });
  } catch {
    // The in-memory copy still works until the app is closed.
  }
}

async function readAndDeletePendingPkce(): Promise<PendingPkce | null> {
  let entry = pendingPkce;
  pendingPkce = null;
  try {
    if (!entry) entry = parsePending((await Preferences.get({ key: PKCE_KEY })).value);
    await Preferences.remove({ key: PKCE_KEY });
  } catch {
    // Fall through with whatever was read.
  }
  return isPendingFresh(entry, Date.now()) ? entry : null;
}

/** Single use: returns the pending sign-in (if fresh) and deletes it. Calls are serialised. */
function takePendingPkce(): Promise<PendingPkce | null> {
  const run = pkceQueue.then(readAndDeletePendingPkce);
  pkceQueue = run.catch(() => undefined);
  return run;
}

async function openSystemBrowser(consent: boolean): Promise<void> {
  let challenge: string;
  let verifier: string;
  try {
    verifier = generateVerifier();
    challenge = await challengeFromVerifier(verifier);
  } catch (error) {
    const message = error instanceof Error && error.message ? error.message : 'Secure sign-in is not available.';
    emitAuthEvent({ type: 'error', message });
    return;
  }
  await savePendingPkce({ verifier, at: Date.now() });
  const url = `${API_BASE}/auth/google?app=1&challenge=${challenge}${consent ? '&consent=1' : ''}`;
  try {
    await Browser.open({ url });
  } catch {
    void takePendingPkce();
    emitAuthEvent({ type: 'error', message: 'Could not open the browser for Google sign-in.' });
  }
}

/** Sends the browser to Google. The server brings it back here once you approve. */
export function startGoogleSignIn(): void {
  if (isNativeApp()) void openSystemBrowser(false);
  else window.location.assign('/auth/google');
}

/** Same, but asks Google for fresh Calendar/Tasks permission. */
export function reconnectGoogle(): void {
  if (isNativeApp()) void openSystemBrowser(true);
  else window.location.assign('/auth/google?consent=1');
}

export async function signOut(): Promise<void> {
  try {
    // The token must still be saved here: the server ends the session it belongs to.
    await apiFetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
  } catch {
    // Signing out locally is enough if the server cannot be reached.
  }
  if (isNativeApp()) {
    await setSessionToken(null);
    await takePendingPkce();
  }
}

/** Reads ?auth_error=... left by the server after a failed sign-in, then cleans the address bar. */
export function takeAuthErrorNotice(): string | null {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('auth_error');
  if (!code) return null;
  url.searchParams.delete('auth_error');
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  return authErrorMessage(code);
}

export type AuthLinkResult =
  | { status: 'ignored' }
  | { status: 'signed-in'; notice?: string }
  | { status: 'error'; message: string };

async function closeBrowser(): Promise<void> {
  try {
    await Browser.close();
  } catch {
    // Android Custom Tabs cannot be closed from the app; the deep link already brought us back.
  }
}

/**
 * Finishes a native sign-in from `novahub://auth?code=...|error=...`. Also fires AUTH_EVENT.
 * Links are ignored unless this app started a sign-in in the last 10 minutes (that entry is used once).
 */
export async function handleAuthDeepLink(url: string): Promise<AuthLinkResult> {
  const link = parseAuthDeepLink(url);
  if (!link) return { status: 'ignored' };
  const pending = await takePendingPkce();
  if (!pending) return { status: 'ignored' };
  await closeBrowser();

  const fail = (message: string): AuthLinkResult => {
    emitAuthEvent({ type: 'error', message });
    return { status: 'error', message };
  };

  if (link.kind === 'error') return fail(authErrorMessage(link.error));

  try {
    const res = await apiFetch(
      '/api/auth/app-exchange',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: link.code, verifier: pending.verifier }),
      },
      { auth: false },
    );
    const data = (await res.json().catch(() => null)) as { token?: unknown; code?: unknown } | null;
    if (!res.ok || typeof data?.token !== 'string' || !data.token) {
      const code = res.status === 429 ? 'rate_limited' : typeof data?.code === 'string' ? data.code : 'failed';
      return fail(authErrorMessage(code));
    }
    await setSessionToken(data.token);
  } catch {
    return fail('Could not reach the Nova Hub server. Check your connection and try again.');
  }

  const notice = link.warning === 'missing_scopes' ? authErrorMessage('missing_scopes') : undefined;
  emitAuthEvent(notice ? { type: 'signed-in', notice } : { type: 'signed-in' });
  return notice ? { status: 'signed-in', notice } : { status: 'signed-in' };
}
