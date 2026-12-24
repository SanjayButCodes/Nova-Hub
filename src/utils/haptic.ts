/** A short buzz on phones that support it; skipped when the system asks for less motion. */
export function haptic(ms = 10): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  try {
    navigator.vibrate(ms);
  } catch {
    // Some browsers block vibration outside a tap.
  }
}
