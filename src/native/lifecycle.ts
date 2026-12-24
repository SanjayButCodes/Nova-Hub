import { App } from '@capacitor/app';

/** Runs `callback` each time the Android app comes back to the foreground. Returns the unsubscribe function. */
export function onAppResume(callback: () => void): () => void {
  const handle = App.addListener('resume', callback);
  return () => {
    void handle.then((h) => h.remove()).catch(() => undefined);
  };
}

export function currentTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return '';
  }
}
