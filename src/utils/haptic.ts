import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

/** A short tap: the system haptic engine in the Android app, vibration on phones in the browser. Skipped for reduced motion. */
export function haptic(ms = 10): void {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  if (Capacitor.isNativePlatform()) {
    Haptics.impact({ style: ms >= 30 ? ImpactStyle.Medium : ImpactStyle.Light }).catch(() => undefined);
    return;
  }
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(ms);
  } catch {
    // Some browsers block vibration outside a tap.
  }
}
