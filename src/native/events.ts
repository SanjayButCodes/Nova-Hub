import type { OpenTab } from './deepLink';

/** Window events between the native shell and the React app. */
export const NAVIGATE_EVENT = 'nova:navigate';
/**
 * Fired on `window` when the Android back button is pressed. It is cancelable: a listener that closes
 * something (settings, a modal, the command palette) must call `event.preventDefault()`; otherwise the shell
 * goes back in history, or minimizes the app on the root screen.
 */
export const BACK_EVENT = 'nova:back';

export interface NavigateDetail {
  tab: OpenTab;
}

export function dispatchNavigate(tab: OpenTab): void {
  window.dispatchEvent(new CustomEvent<NavigateDetail>(NAVIGATE_EVENT, { detail: { tab } }));
}

/** Returns true when a listener handled the back press. */
export function dispatchBack(): boolean {
  const event = new CustomEvent(BACK_EVENT, { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}
