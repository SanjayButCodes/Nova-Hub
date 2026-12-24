/** Window event fired when the app sign-in state changes behind the UI's back (native app only). */
export const AUTH_EVENT = 'nova:auth';
export type AuthEventDetail =
  | { type: 'signed-in'; notice?: string }
  | { type: 'signed-out' }
  | { type: 'error'; message: string }
  | { type: 'cancelled' };

export function emitAuthEvent(detail: AuthEventDetail): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<AuthEventDetail>(AUTH_EVENT, { detail }));
  }
}
