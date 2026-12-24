import { useEffect, useRef, useState } from 'react';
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

const SHOW_DELAY_MS = 600;
const EXIT_MS = 300;

interface BannerContent {
  key: string;
  tone: 'red' | 'amber';
  icon: 'wifi' | 'cloud';
  message: string;
  action: { label: string; run: () => void } | null;
}

/** One banner for the most serious connection problem: signed out, no internet, server down, or the Nova offline. */
export function StatusBanner({ now, serverReachable, signedOut, novaStatus, onRetry }: StatusBannerProps) {
  const browserOnline = useBrowserOnline();
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const onRetryRef = useRef(onRetry);
  onRetryRef.current = onRetry;

  const novaDeliberatelyAway =
    novaStatus.bluetoothMode || (novaStatus.hotspotMode && !novaStatus.wifiConnected);
  const novaOffline =
    novaStatus.lastSeenAt !== null && !novaStatus.isOnline && !novaDeliberatelyAway;

  let candidate: BannerContent | null = null;
  if (signedOut) {
    candidate = {
      key: 'signed-out',
      tone: 'red',
      icon: 'cloud',
      message: 'Your sign-in has ended, so changes are not being saved.',
      action: { label: 'Sign in again', run: () => window.location.reload() },
    };
  } else if (!browserOnline) {
    candidate = {
      key: 'browser-offline',
      tone: 'red',
      icon: 'wifi',
      message: 'This device is offline. Changes will not reach your Nova until it is back online.',
      action: null,
    };
  } else if (!serverReachable) {
    candidate = {
      key: 'server-down',
      tone: 'red',
      icon: 'cloud',
      message: SERVER_UNREACHABLE_MESSAGE,
      action: { label: 'Try again', run: () => onRetryRef.current() },
    };
  } else if (novaOffline) {
    const seen = new Date(novaStatus.lastSeenAt as string).getTime();
    const ago = Number.isFinite(seen) ? describeAge((now.getTime() - seen) / 1000) : 'a while ago';
    candidate = {
      key: `nova-offline-${novaStatus.lastSeenAt}`,
      tone: 'amber',
      icon: 'wifi',
      message: `Your Nova is offline (last seen ${ago}). Alarms stored on the Nova keep working.`,
      action: null,
    };
  }

  // A dismissed message stays hidden until the problem goes away and comes back.
  const candidateKey = candidate?.key ?? null;
  useEffect(() => {
    if (candidateKey === null) setDismissedKey(null);
  }, [candidateKey]);
  const wanted = candidate && candidate.key !== dismissedKey ? candidate : null;
  const wantedRef = useRef(wanted);
  wantedRef.current = wanted;
  const wantedKey = wanted?.key ?? null;
  const wantedMessage = wanted?.message ?? null;

  // Shown only after a short delay, so a status that flips back quickly never flashes the banner.
  const [content, setContent] = useState<BannerContent | null>(null);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const hasContentRef = useRef(false);
  hasContentRef.current = content !== null;

  useEffect(() => {
    if (wantedRef.current) {
      if (hasContentRef.current) {
        setContent(wantedRef.current);
        setOpen(true);
        return;
      }
      const timer = window.setTimeout(() => {
        setContent(wantedRef.current);
        setOpen(true);
      }, SHOW_DELAY_MS);
      return () => window.clearTimeout(timer);
    }
    setOpen(false);
    const timer = window.setTimeout(() => setContent(null), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [wantedKey, wantedMessage]);

  // The banner mounts collapsed, so the height can animate open.
  const mounted = content !== null;
  useEffect(() => {
    if (!open || !mounted) {
      setExpanded(false);
      return;
    }
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => setExpanded(true));
    });
    return () => {
      window.cancelAnimationFrame(first);
      window.cancelAnimationFrame(second);
    };
  }, [open, mounted]);

  if (!content) return null;

  const Icon = content.icon === 'wifi' ? WifiOff : CloudOff;
  const colors =
    content.tone === 'red'
      ? 'border-red-200 bg-red-50 text-red-900'
      : 'border-amber-200 bg-amber-50 text-amber-900';
  const dismissible = content.key !== 'signed-out';
  const shown = open && expanded;

  // The grid row animates 0fr -> 1fr, so the page below slides instead of jumping.
  return (
    <div
      className="sticky top-[calc(max(0.625rem,env(safe-area-inset-top))+3.9rem)] z-20 grid transition-[grid-template-rows,opacity] duration-300 ease-out md:top-4"
      style={{ gridTemplateRows: shown ? '1fr' : '0fr', opacity: shown ? 1 : 0 }}
      aria-hidden={shown ? undefined : true}
    >
      <div className="min-h-0 overflow-hidden">
        <div className="px-3 pb-1 pt-1 sm:px-6 md:px-0 md:pb-4 md:pt-0">
          <div
            role={content.tone === 'red' ? 'alert' : 'status'}
            className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border px-4 py-3 text-xs shadow-xs ${colors}`}
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 flex-1 basis-48 font-medium leading-snug">{content.message}</p>
            <div className="flex shrink-0 items-center gap-1.5">
              {content.action && (
                <button
                  type="button"
                  onClick={content.action.run}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-white px-3 font-semibold text-slate-900 shadow-xs hover:bg-slate-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{content.action.label}</span>
                </button>
              )}
              {dismissible && (
                <button
                  type="button"
                  onClick={() => setDismissedKey(content.key)}
                  aria-label="Hide this message"
                  className={`inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl ${
                    content.tone === 'red' ? 'hover:bg-red-100' : 'hover:bg-amber-100'
                  }`}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
