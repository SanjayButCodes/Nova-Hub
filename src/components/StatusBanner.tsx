import { useEffect, useState } from 'react';
import { CloudOff, RefreshCw, WifiOff, X } from 'lucide-react';
import type { NovaDeviceStatus } from '../types/hub';
import { describeAge, SERVER_UNREACHABLE_MESSAGE } from '../utils/friendlyError';

interface StatusBannerProps {
  now: Date;
  /** The last status request to the server worked. */
  serverReachable: boolean;
  /** The server answered 401: the sign-in cookie is gone. */
  signedOut: boolean;
  novaStatus: NovaDeviceStatus;
  onRetry: () => void;
}

function useBrowserOnline(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return online;
}

/** One banner for the most serious connection problem: signed out, no internet, server down, or the Nova offline. */
export function StatusBanner({ now, serverReachable, signedOut, novaStatus, onRetry }: StatusBannerProps) {
  const browserOnline = useBrowserOnline();
  const [dismissedNovaFor, setDismissedNovaFor] = useState<string | null>(null);

  const novaDeliberatelyAway =
    novaStatus.bluetoothMode || (novaStatus.hotspotMode && !novaStatus.wifiConnected);
  const novaOffline =
    novaStatus.lastSeenAt !== null && !novaStatus.isOnline && !novaDeliberatelyAway;

  let tone: 'red' | 'amber';
  let icon: 'wifi' | 'cloud';
  let message: string;
  let action: { label: string; run: () => void } | null = null;
  let dismissible = false;

  if (signedOut) {
    tone = 'red';
    icon = 'cloud';
    message = 'Your sign-in has ended, so changes are not being saved.';
    action = { label: 'Sign in again', run: () => window.location.reload() };
  } else if (!browserOnline) {
    tone = 'red';
    icon = 'wifi';
    message = 'This device is offline. Changes will not reach your Nova until it is back online.';
  } else if (!serverReachable) {
    tone = 'red';
    icon = 'cloud';
    message = SERVER_UNREACHABLE_MESSAGE;
    action = { label: 'Try again', run: onRetry };
  } else if (novaOffline && dismissedNovaFor !== novaStatus.lastSeenAt) {
    const seen = new Date(novaStatus.lastSeenAt as string).getTime();
    const ago = Number.isFinite(seen) ? describeAge((now.getTime() - seen) / 1000) : 'a while ago';
    tone = 'amber';
    icon = 'wifi';
    message = `Your Nova is offline (last seen ${ago}). Alarms stored on the Nova keep working.`;
    dismissible = true;
  } else {
    return null;
  }

  const Icon = icon === 'wifi' ? WifiOff : CloudOff;
  const colors =
    tone === 'red'
      ? 'border-red-200 bg-red-50 text-red-900'
      : 'border-amber-200 bg-amber-50 text-amber-900';

  return (
    <div
      role={tone === 'red' ? 'alert' : 'status'}
      className={`animate-banner-in sticky top-[calc(max(0.625rem,env(safe-area-inset-top))+3.9rem)] z-20 mx-3 mt-1 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border px-4 py-3 text-xs shadow-sm backdrop-blur-md sm:mx-6 md:top-4 md:mx-0 md:mt-0 md:mb-4 ${colors}`}
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1 basis-48 font-medium leading-snug">{message}</p>
      <div className="flex shrink-0 items-center gap-1.5">
        {action && (
          <button
            type="button"
            onClick={action.run}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-white px-3 font-semibold text-slate-900 shadow-xs hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{action.label}</span>
          </button>
        )}
        {dismissible && (
          <button
            type="button"
            onClick={() => setDismissedNovaFor(novaStatus.lastSeenAt)}
            aria-label="Hide this message"
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl hover:bg-amber-100"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
