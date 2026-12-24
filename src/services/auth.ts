import type { SessionInfo } from '../types/hub';
import { authErrorMessage } from '../utils/today';

const SIGNED_OUT: SessionInfo = {
  user: null,
  googleLinked: false,
  googleConfigured: false,
  demo: false,
  aiBriefing: false,
};

export async function fetchSession(): Promise<SessionInfo> {
  try {
    const res = await fetch('/api/auth/me');
    if (!res.ok) return SIGNED_OUT;
    return (await res.json()) as SessionInfo;
  } catch {
    return SIGNED_OUT;
  }
}

/** Sends the browser to Google. The server brings it back here once you approve. */
export function startGoogleSignIn(): void {
  window.location.assign('/auth/google');
}

/** Same, but asks Google for fresh Calendar/Tasks permission. */
export function reconnectGoogle(): void {
  window.location.assign('/auth/google?consent=1');
}

export async function signOut(): Promise<void> {
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
  } catch {
    // Signing out locally is enough if the server cannot be reached.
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
