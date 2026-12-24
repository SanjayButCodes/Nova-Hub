import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Keyboard } from '@capacitor/keyboard';
import { SplashScreen } from '@capacitor/splash-screen';
import { emitAuthEvent, handleAuthDeepLink } from '../services/auth';
import { initNativeAuth } from '../services/api';
import { saveActiveTab } from '../services/storageService';
import { parseOpenDeepLink } from './deepLink';
import { dispatchBack, dispatchNavigate } from './events';
import './native.css';

interface NovaShellPlugin {
  setBars(options: { color: string; darkIcons: boolean }): Promise<void>;
}

const NovaShell = registerPlugin<NovaShellPlugin>('NovaShell');

// Page backgrounds of the two themes (index.css: white UI, `html.dark body`).
const LIGHT_BAR_COLOR = '#FFFFFF';
const DARK_BAR_COLOR = '#0B1120';

let started = false;

/** `novahub://open/<tab>` from a widget: remember the tab for a cold start and tell a running app to switch. */
function handleOpenLink(url: string): boolean {
  const tab = parseOpenDeepLink(url);
  if (!tab) return false;
  saveActiveTab(tab);
  dispatchNavigate(tab);
  return true;
}

/** Back button contract: `nova:back` listeners may consume it; otherwise go back in history, else minimize (never exit). */
function installBackButton(): void {
  void App.addListener('backButton', ({ canGoBack }) => {
    if (dispatchBack()) return;
    if (canGoBack) window.history.back();
    else void App.minimizeApp();
  });
}

function installKeyboardClass(): void {
  const root = document.documentElement;
  void Keyboard.addListener('keyboardWillShow', () => root.classList.add('keyboard-open'));
  void Keyboard.addListener('keyboardDidShow', () => {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      el.scrollIntoView({ block: 'center' });
    }
  });
  void Keyboard.addListener('keyboardWillHide', () => root.classList.remove('keyboard-open'));
}

/** System bars follow the theme: white with dark icons, or the dark page colour with light icons. */
function syncSystemBars(): void {
  const dark = document.documentElement.classList.contains('dark');
  NovaShell.setBars({ color: dark ? DARK_BAR_COLOR : LIGHT_BAR_COLOR, darkIcons: !dark }).catch(() => undefined);
}

/** Fades the launch splash out once React has put something on screen (or after 2 s, whatever happens). */
function hideSplashWhenMounted(): void {
  let done = false;
  const root = document.getElementById('root');
  const observer = new MutationObserver(() => {
    if (root && root.childNodes.length > 0) requestAnimationFrame(() => requestAnimationFrame(hide));
  });
  function hide() {
    if (done) return;
    done = true;
    observer.disconnect();
    SplashScreen.hide({ fadeOutDuration: 200 }).catch(() => undefined);
  }
  if (root) observer.observe(root, { childList: true });
  window.setTimeout(hide, 2000);
}

/** One-time setup for the Android app: saved sign-in, deep links, shell styling. Call before first render. */
export async function bootstrapNative(): Promise<void> {
  if (started) return;
  started = true;

  document.documentElement.classList.add('native-app');
  hideSplashWhenMounted();
  installBackButton();
  installKeyboardClass();
  if (Capacitor.isPluginAvailable('NovaShell')) {
    syncSystemBars();
    new MutationObserver(syncSystemBars).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }
  await initNativeAuth();

  void App.addListener('appUrlOpen', ({ url }) => {
    if (!handleOpenLink(url)) void handleAuthDeepLink(url);
  });
  // Closing the browser without finishing lets the sign-in button work again.
  void Browser.addListener('browserFinished', () => {
    emitAuthEvent({ type: 'cancelled' });
  });

  // The app may have been started from the sign-in link after the system killed it. Waits briefly so the
  // first screen already knows the result, but never blocks startup on a slow network.
  try {
    const launch = await App.getLaunchUrl();
    if (launch?.url && !handleOpenLink(launch.url)) {
      await Promise.race([handleAuthDeepLink(launch.url), new Promise((resolve) => setTimeout(resolve, 8000))]);
    }
  } catch {
    // No launch URL support: the appUrlOpen listener still covers links while the app runs.
  }
}
