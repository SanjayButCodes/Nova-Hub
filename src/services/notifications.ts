import type { PushNotificationConfig } from '../types/hub';
import { nativeAlertsSupported, requestNativeAlerts, showNativeNotification } from '../native/nativeNotifications';
import { isNativeApp } from './api';

let swRegPromise: Promise<ServiceWorkerRegistration | null> | null = null;

// Phones only show notifications through a service worker.
async function ensureServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (isNativeApp()) return null;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  swRegPromise ??= navigator.serviceWorker.register('/sw.js').catch(() => null);
  return swRegPromise;
}

export async function requestBrowserAlerts(): Promise<{
  permissionState: PushNotificationConfig['permissionState'];
  message: string;
}> {
  if (isNativeApp()) return requestNativeAlerts();
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return { permissionState: 'unsupported', message: 'Notifications are not supported in this browser.' };
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    return {
      permissionState: permission,
      message:
        permission === 'denied'
          ? 'Notifications are blocked in your browser settings.'
          : 'Notification permission was dismissed.',
    };
  }

  await ensureServiceWorker();
  return { permissionState: 'granted', message: 'Browser alerts are on while Nova Hub is open.' };
}

export async function showNovaNotification(params: {
  title: string;
  body: string;
  tag: string;
}): Promise<boolean> {
  if (nativeAlertsSupported()) return showNativeNotification(params);
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return false;
  if (Notification.permission !== 'granted') return false;

  const swReg = await ensureServiceWorker();
  if (swReg) {
    try {
      await swReg.showNotification(params.title, {
        body: params.body,
        tag: params.tag,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
      });
      return true;
    } catch {
      // Fall back to a plain notification below.
    }
  }

  try {
    new Notification(params.title, { body: params.body, tag: params.tag, icon: '/icons/icon-192.png' });
    return true;
  } catch {
    return false;
  }
}
