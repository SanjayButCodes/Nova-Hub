import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { emitAuthEvent, handleAuthDeepLink } from '../services/auth';
import { initNativeAuth } from '../services/api';

let started = false;

/** One-time setup for the Android app: saved sign-in, deep links, shell styling. Call before first render. */
export async function bootstrapNative(): Promise<void> {
  if (started) return;
  started = true;

  document.documentElement.classList.add('native-app');
  await initNativeAuth();

  void App.addListener('appUrlOpen', ({ url }) => {
    void handleAuthDeepLink(url);
  });
  // Closing the browser without finishing lets the sign-in button work again.
  void Browser.addListener('browserFinished', () => {
    emitAuthEvent({ type: 'cancelled' });
  });

  // The app may have been started from the sign-in link after the system killed it. Waits briefly so the
  // first screen already knows the result, but never blocks startup on a slow network.
  try {
    const launch = await App.getLaunchUrl();
    if (launch?.url) {
      await Promise.race([handleAuthDeepLink(launch.url), new Promise((resolve) => setTimeout(resolve, 8000))]);
    }
  } catch {
    // No launch URL support: the appUrlOpen listener still covers links while the app runs.
  }
}
