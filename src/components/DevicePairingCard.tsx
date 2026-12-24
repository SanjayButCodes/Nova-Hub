import { useEffect, useState } from 'react';
import { Check, ChevronDown, Clock, Copy, Eye, EyeOff, KeyRound, RefreshCw, Wifi } from 'lucide-react';
import { fetchDeviceInfo, rotateDeviceToken } from '../services/esp32CommandBridge';
import type { DeviceInfo, NovaDeviceStatus } from '../types/hub';
import { formatShortClock } from '../utils/deskLogic';
import { StatusDot } from './StatusDot';

interface DevicePairingCardProps {
  novaStatus: NovaDeviceStatus;
  googleLinked: boolean;
  isDemo: boolean;
  onReconnectGoogle: () => void;
}

interface CopyFieldProps {
  id: string;
  label: string;
  value: string;
  hint?: string;
  secret?: boolean;
  copied: boolean;
  onCopy: () => void;
}

function CopyField({ id, label, value, hint, secret = false, copied, onCopy }: CopyFieldProps) {
  const [revealed, setRevealed] = useState(false);

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[11px] font-medium text-slate-600">
        {label}
      </label>
      <div className="flex items-stretch gap-2">
        <input
          id={id}
          readOnly
          value={value}
          type={secret && !revealed ? 'password' : 'text'}
          onFocus={(e) => e.currentTarget.select()}
          autoComplete="off"
          spellCheck={false}
          className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-white/85 bg-white/85 px-3 font-mono text-xs text-slate-900"
        />
        {secret && (
          <button
            type="button"
            onClick={() => setRevealed((prev) => !prev)}
            aria-label={revealed ? 'Hide token' : 'Show token'}
            className="inline-flex min-h-[44px] w-11 shrink-0 items-center justify-center rounded-xl bg-white/80 text-slate-700 transition-colors hover:bg-white"
          >
            {revealed ? (
              <EyeOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Eye className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        )}
        <button
          type="button"
          onClick={onCopy}
          aria-label={`Copy ${label.toLowerCase()}`}
          className="inline-flex min-h-[44px] w-11 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white transition-colors hover:bg-slate-800 active:scale-95"
        >
          {copied ? (
            <Check className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Copy className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>
      {hint && <p className="text-[11px] text-slate-600">{hint}</p>}
    </div>
  );
}

export function DevicePairingCard({
  novaStatus,
  googleLinked,
  isDemo,
  onReconnectGoogle,
}: DevicePairingCardProps) {
  const [info, setInfo] = useState<DeviceInfo | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [isRotating, setIsRotating] = useState(false);
  const [howToOpen, setHowToOpen] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchDeviceInfo().then((next) => {
      if (cancelled) return;
      if (next) setInfo(next);
      else setLoadFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!copiedKey) return;
    const t = window.setTimeout(() => setCopiedKey(null), 1600);
    return () => window.clearTimeout(t);
  }, [copiedKey]);

  const copyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
    } catch {
      // Clipboard needs a secure page; the field is selectable by hand instead.
    }
  };

  const handleRotate = async () => {
    setIsRotating(true);
    const next = await rotateDeviceToken();
    if (next) setInfo(next);
    setIsRotating(false);
    setConfirmRotate(false);
  };

  const lastSeen = novaStatus.lastSeenAt ? formatShortClock(new Date(novaStatus.lastSeenAt)) : null;
  const lanUrl = info?.lanUrls[0];
  const serverAddress = lanUrl ?? info?.serverUrl ?? '';
  // null means automatic: the how-to stays open until the Nova has checked in once.
  const showHowTo = howToOpen ?? !novaStatus.lastSeenAt;

  const howToSteps = [
    'Power on the Nova. Its screen shows a Wi-Fi name (Nova-Hub) and a password.',
    'On your phone, join that Wi-Fi with that password. The setup page opens by itself. If it does not, type 192.168.4.1 in the phone browser.',
    'On the setup page, choose your home Wi-Fi and type its password.',
    `Type the server address${serverAddress ? ` (${serverAddress})` : ''} and the device token from this card.`,
    'Tap Save. The Nova joins your home Wi-Fi and "Nova check-in" in the checklist turns ready.',
  ];

  const steps = [
    {
      id: 'google',
      icon: Check,
      done: googleLinked,
      label: 'Google Calendar and Tasks',
      detail: isDemo ? 'Demo mode: sample data' : googleLinked ? 'Connected' : 'Not connected yet',
    },
    {
      id: 'nova',
      icon: Wifi,
      done: novaStatus.isOnline,
      label: 'Nova check-in',
      detail: novaStatus.isOnline
        ? `Online, last seen ${lastSeen ?? 'just now'}`
        : lastSeen
          ? `Offline, last seen ${lastSeen}`
          : 'Waiting for the first check-in',
    },
    {
      id: 'clock',
      icon: Clock,
      done: novaStatus.ntpSynced,
      label: 'Nova clock',
      detail: novaStatus.ntpSynced ? 'Synced with the internet' : 'Waiting for the Nova to sync its clock',
    },
  ];
  const readyCount = steps.filter((s) => s.done).length;
  const allReady = readyCount === steps.length;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <p className="flex min-w-0 items-center gap-2 text-sm font-semibold text-slate-900">
          {allReady ? (
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-800">
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          ) : (
            <KeyRound className="h-4 w-4 shrink-0 text-slate-700" aria-hidden="true" />
          )}
          <span className="truncate">{allReady ? 'Your Nova is connected' : 'Connect your Nova'}</span>
        </p>
        <span
          className={`shrink-0 font-mono text-xs tabular-nums ${allReady ? 'text-emerald-700' : 'text-slate-600'}`}
        >
          {readyCount}/{steps.length} ready
        </span>
      </div>

      <ul aria-label="Setup checklist" className="flex flex-col gap-2.5">
        {steps.map((step) => {
          const Icon = step.icon;
          return (
            <li key={step.id} className="flex items-center gap-3 rounded-2xl bg-white/60 px-3.5 py-3">
              <span
                className={`relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                  step.done ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200/70 text-slate-600'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {step.id === 'nova' && step.done && <StatusDot online className="absolute -right-0.5 -top-0.5" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-semibold text-slate-900">{step.label}</span>
                <span className="block text-[11px] text-slate-600">{step.detail}</span>
              </span>
              {step.id === 'google' && !googleLinked && !isDemo && (
                <button
                  type="button"
                  onClick={onReconnectGoogle}
                  className="inline-flex min-h-[44px] shrink-0 items-center rounded-xl bg-blue-700 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 active:scale-95"
                >
                  Connect
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {info ? (
        <div className="flex flex-col gap-4">
          <CopyField
            id="nova-server-address"
            label="Server address"
            value={serverAddress}
            hint={
              lanUrl
                ? 'Type this address on the Nova setup page (not "localhost"). The Nova must join the same home Wi-Fi as the computer running Nova Hub.'
                : info.serverUrl.startsWith('https://')
                  ? 'Type this address on the Nova setup page. The Nova reaches it over the internet, so it works from any Wi-Fi.'
                  : 'No home-network address found. Connect the computer running Nova Hub to your home Wi-Fi, then refresh the page. "localhost" will not work on the Nova.'
            }
            copied={copiedKey === 'url'}
            onCopy={() => void copyValue('url', serverAddress)}
          />
          <CopyField
            id="nova-device-token"
            label="Device token"
            value={info.deviceToken}
            secret
            hint="Keep it private. It lets a device read your schedule and receive commands."
            copied={copiedKey === 'token'}
            onCopy={() => void copyValue('token', info.deviceToken)}
          />

          {confirmRotate ? (
            <div role="alertdialog" aria-label="Create a new token" className="flex flex-col gap-2 rounded-2xl bg-amber-50/90 px-3.5 py-3">
              <p className="text-xs font-medium text-amber-900">
                The Nova stops connecting until you enter the new token. Hold its button C for 3 seconds to open the
                setup Wi-Fi again. Continue?
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleRotate()}
                  disabled={isRotating}
                  className="inline-flex min-h-[44px] items-center rounded-xl bg-amber-700 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-amber-800 disabled:opacity-60"
                >
                  {isRotating ? 'Creating...' : 'Create new token'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRotate(false)}
                  className="inline-flex min-h-[44px] items-center rounded-xl bg-white/80 px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-white"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmRotate(true)}
              className="inline-flex min-h-[44px] w-fit items-center gap-1.5 rounded-xl px-1 text-xs font-medium text-slate-700 transition-colors hover:text-slate-900"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Create a new token</span>
            </button>
          )}
        </div>
      ) : (
        <p className="text-xs text-slate-600">
          {loadFailed ? 'Could not load the device token. Reload the page.' : 'Loading...'}
        </p>
      )}

      <div className="rounded-2xl bg-white/60">
        <button
          type="button"
          onClick={() => setHowToOpen(!showHowTo)}
          aria-expanded={showHowTo}
          aria-controls="nova-howto-body"
          className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-2xl px-3.5 text-left"
        >
          <span className="text-xs font-semibold text-slate-900">How to connect</span>
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-slate-600 transition-transform duration-200 ${showHowTo ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </button>
        {showHowTo && (
          <div id="nova-howto-body" className="flex flex-col gap-2.5 px-3.5 pb-3.5">
            <ol className="list-decimal space-y-1.5 pl-5 text-xs leading-normal text-slate-700 marker:font-semibold marker:text-slate-600">
              {howToSteps.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ol>
            <p className="text-[11px] text-slate-600">
              Already set up? To change the Wi-Fi, server address or token, hold button C on the Nova for 3 seconds.
              The setup Wi-Fi opens again: continue from step 2.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
