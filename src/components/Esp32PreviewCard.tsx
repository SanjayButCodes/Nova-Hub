import { useEffect, useState, type FormEvent } from 'react';
import { BellOff, BellRing, Moon, RefreshCw } from 'lucide-react';
import type {
  Esp32HardwareConfig,
  Esp32SyncLogEntry,
  NovaDeviceStatus,
} from '../types/hub';
import {
  computeEffectiveLcdBrightness,
  formatDisplayTime,
  formatShortClock,
} from '../utils/deskLogic';
import type { LcdPreviewInput } from '../utils/lcdPreview';
import type { SettingsSectionId } from '../utils/settingsNav';
import { EmptyState } from './EmptyState';
import NovaLcdMessageCard from './NovaLcdMessageCard';
import NovaSoundsCard from './NovaSoundsCard';
import { NovaLcdPreview } from './NovaLcdPreview';

/** The app data the Nova screen preview is built from. */
export type LcdPreviewData = Pick<
  LcdPreviewInput,
  'schedule' | 'tasks' | 'habits' | 'weather' | 'alarms' | 'pomodoro' | 'googleLinked'
>;

interface Esp32PreviewCardProps {
  now: Date;
  lcdData: LcdPreviewData;
  ringingLabel: string | null;
  logs: Esp32SyncLogEntry[];
  novaStatus: NovaDeviceStatus;
  esp32Config: Esp32HardwareConfig;
  lastPeriodicSyncAt: string | null;
  isAlarmFiring: boolean;
  onDismissAlarm: (origin?: { x: number; y: number }) => void;
  onSaveEsp32Config: (
    next: Esp32HardwareConfig,
    origin?: { x: number; y: number },
  ) => void;
  onOpenSettings: (section: SettingsSectionId) => void;
  onSendLcdMessage: (message: { top: string; bottom: string; seconds: number }) => void;
}

function getButtonOrigin(btn: HTMLElement | null): { x: number; y: number } | undefined {
  if (!btn) return undefined;
  const rect = btn.getBoundingClientRect();
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  };
}

export function Esp32PreviewCard({
  now,
  lcdData,
  ringingLabel,
  logs,
  novaStatus,
  esp32Config,
  lastPeriodicSyncAt,
  isAlarmFiring,
  onDismissAlarm,
  onSaveEsp32Config,
  onOpenSettings,
  onSendLcdMessage,
}: Esp32PreviewCardProps) {
  const [draft, setDraft] = useState<Esp32HardwareConfig>(esp32Config);
  const [savedToast, setSavedToast] = useState(false);

  useEffect(() => {
    setDraft(esp32Config);
  }, [esp32Config]);

  useEffect(() => {
    if (!savedToast) return;
    const t = window.setTimeout(() => setSavedToast(false), 1800);
    return () => window.clearTimeout(t);
  }, [savedToast]);

  const handleSaveConfig = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const btn = e.currentTarget.querySelector<HTMLElement>('button[type="submit"]');
    onSaveEsp32Config(draft, getButtonOrigin(btn));
    setSavedToast(true);
  };

  const periodicLabel = lastPeriodicSyncAt
    ? formatShortClock(new Date(lastPeriodicSyncAt))
    : 'Every 5m';

  const effectiveBrightness = computeEffectiveLcdBrightness(draft, now, 0);

  const lcdInput: LcdPreviewInput = {
    ...lcdData,
    now,
    ringingLabel,
    deviceOffline: novaStatus.lastSeenAt !== null && !novaStatus.isOnline,
    wifiSsid: novaStatus.connectedWifi,
    wifiConnected: novaStatus.wifiConnected,
    serverOk: novaStatus.isOnline,
    lastSeenAt: novaStatus.lastSeenAt,
  };

  return (
    <div className="flex w-full flex-col gap-4 sm:gap-5">
      <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-12 items-start">
        {/* Left: live screen preview and Auto-Dim LCD controls (Watchdog lives in Connectivity, Sound in Essentials) */}
        <div className="flex flex-col gap-4 sm:gap-5 lg:col-span-6">
          {isAlarmFiring && (
            <div
              role="status"
              className="liquid-glass animate-card-in flex flex-wrap items-center justify-between gap-3 rounded-3xl px-4 py-3"
            >
              <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-amber-900">
                <BellRing className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{ringingLabel ? `${ringingLabel} is ringing` : 'Alarm is ringing'}</span>
              </span>
              <button
                type="button"
                onClick={(e) => onDismissAlarm(getButtonOrigin(e.currentTarget))}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-amber-700 px-3.5 text-xs font-semibold text-white transition-transform hover:bg-amber-800 active:scale-95 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Dismiss on Nova</span>
              </button>
            </div>
          )}
          <NovaLcdPreview input={lcdInput} brightnessPct={effectiveBrightness} />
          <NovaLcdMessageCard onSend={onSendLcdMessage} online={novaStatus.isOnline} />
          <NovaSoundsCard config={esp32Config} onSave={onSaveEsp32Config} />
          <form
            onSubmit={handleSaveConfig}
            className="liquid-glass animate-card-in animate-delay-1 flex flex-col gap-4 rounded-3xl p-5"
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/60">
              <div className="flex items-center gap-2">
                <Moon className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <h3 className="text-base font-semibold text-slate-900 tracking-tight">
                  Auto-Dim LCD
                </h3>
              </div>
              <span className="font-mono text-xs text-slate-600 tabular-nums">
                Now {effectiveBrightness}%
              </span>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-2xl bg-white/60 px-3.5 py-3">
              <span className="text-xs font-semibold text-slate-900">
                Auto-Dim at Night &amp; Idle
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={draft.autoDimEnabled}
                aria-label="Toggle auto-dim LCD"
                onClick={() =>
                  setDraft((prev) => ({
                    ...prev,
                    autoDimEnabled: !prev.autoDimEnabled,
                  }))
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-200 ${
                  draft.autoDimEnabled ? 'bg-blue-700' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform duration-200 ${
                    draft.autoDimEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-slate-600">Night start</span>
                <select
                  disabled={!draft.autoDimEnabled}
                  value={draft.nightDimStart}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, nightDimStart: e.target.value }))
                  }
                  className="min-h-[40px] rounded-xl border border-white/85 bg-white/85 px-2.5 font-mono text-xs text-slate-900 tabular-nums disabled:opacity-50"
                >
                  {Array.from({ length: 48 }, (_, idx) => {
                    const hh = String(Math.floor(idx / 2)).padStart(2, '0');
                    const mm = idx % 2 === 0 ? '00' : '30';
                    const val = `${hh}:${mm}`;
                    return (
                      <option key={val} value={val}>
                        {formatDisplayTime(val)}
                      </option>
                    );
                  })}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-slate-600">Night end</span>
                <select
                  disabled={!draft.autoDimEnabled}
                  value={draft.nightDimEnd}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, nightDimEnd: e.target.value }))
                  }
                  className="min-h-[40px] rounded-xl border border-white/85 bg-white/85 px-2.5 font-mono text-xs text-slate-900 tabular-nums disabled:opacity-50"
                >
                  {Array.from({ length: 48 }, (_, idx) => {
                    const hh = String(Math.floor(idx / 2)).padStart(2, '0');
                    const mm = idx % 2 === 0 ? '00' : '30';
                    const val = `${hh}:${mm}`;
                    return (
                      <option key={val} value={val}>
                        {formatDisplayTime(val)}
                      </option>
                    );
                  })}
                </select>
              </label>

              <label className="flex flex-col gap-1 col-span-2 sm:col-span-1">
                <span className="text-[11px] font-medium text-slate-600">Idle dim</span>
                <select
                  disabled={!draft.autoDimEnabled}
                  value={draft.idleDimSeconds}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      idleDimSeconds: Number(e.target.value),
                    }))
                  }
                  className="min-h-[40px] rounded-xl border border-white/85 bg-white/85 px-2.5 text-xs text-slate-900 disabled:opacity-50"
                >
                  <option value={30}>30s</option>
                  <option value={60}>60s</option>
                  <option value={120}>2 min</option>
                  <option value={300}>5 min</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-slate-600">
                  Day brightness
                </span>
                <select
                  value={draft.dayBrightnessPct}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      dayBrightnessPct: Number(e.target.value),
                    }))
                  }
                  className="min-h-[40px] rounded-xl border border-white/85 bg-white/85 px-2.5 font-mono text-xs text-slate-900 tabular-nums"
                >
                  <option value={60}>60%</option>
                  <option value={75}>75%</option>
                  <option value={90}>90%</option>
                  <option value={100}>100%</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-slate-600">
                  Night brightness
                </span>
                <select
                  disabled={!draft.autoDimEnabled}
                  value={draft.nightBrightnessPct}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      nightBrightnessPct: Number(e.target.value),
                    }))
                  }
                  className="min-h-[40px] rounded-xl border border-white/85 bg-white/85 px-2.5 font-mono text-xs text-slate-900 tabular-nums disabled:opacity-50"
                >
                  <option value={5}>5%</option>
                  <option value={15}>15%</option>
                  <option value={25}>25%</option>
                  <option value={40}>40%</option>
                </select>
              </label>
            </div>

            <button
              type="submit"
              className={`flex min-h-[42px] w-full items-center justify-center rounded-2xl px-4 text-xs font-semibold text-white transition-all active:scale-[0.99] ${
                savedToast
                  ? 'bg-emerald-700 hover:bg-emerald-800'
                  : 'bg-blue-700 hover:bg-blue-800'
              }`}
            >
              {savedToast ? 'Saved to Nova' : 'Save Display Settings'}
            </button>
          </form>
        </div>

        {/* Right: Live Nova updates */}
        <div className="flex flex-col gap-4 sm:gap-5 lg:col-span-6">
          <section
            aria-labelledby="nova-setup-heading"
            className="liquid-glass animate-card-in flex flex-wrap items-center justify-between gap-3 rounded-3xl p-5"
          >
            <div className="min-w-0 flex-1 basis-56">
              <h3 id="nova-setup-heading" className="text-base font-semibold tracking-tight text-slate-900">
                Nova setup
              </h3>
              <p className="mt-0.5 text-xs text-slate-600">
                Server address, device token and firmware updates are in Settings.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onOpenSettings('nova')}
                className="inline-flex min-h-[44px] items-center rounded-xl bg-white/80 px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                Connection
              </button>
              <button
                type="button"
                onClick={() => onOpenSettings('firmware')}
                className="inline-flex min-h-[44px] items-center rounded-xl bg-white/80 px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                Firmware
              </button>
            </div>
          </section>

          <section
            aria-labelledby="nova-updates-heading"
            className="liquid-glass animate-card-in animate-delay-2 flex flex-col rounded-3xl p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/60">
              <h3
                id="nova-updates-heading"
                className="text-base font-semibold text-slate-900 tracking-tight"
              >
                Live Nova Updates
              </h3>
              <span className="inline-flex items-center gap-1 text-[11px] font-mono font-medium text-blue-700 tabular-nums">
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                <span>{periodicLabel}</span>
              </span>
            </div>

            {logs.length === 0 ? (
              <EmptyState
                icon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
                title="No sync activity yet"
                hint="Changes you make here and updates from your Nova will show up in this list."
              />
            ) : (
              <ul
                aria-label="Live Nova sync activity"
                className="mt-3.5 divide-y divide-slate-200/60"
              >
                {logs.slice(0, 8).map((entry) => {
                  const dt = new Date(entry.timestamp);
                  const timeStr = Number.isNaN(dt.getTime())
                    ? 'Just now'
                    : formatShortClock(dt);
                  return (
                    <li
                      key={entry.id}
                      className="animate-card-in flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0 text-xs text-slate-700"
                    >
                      <span className="truncate">{entry.message}</span>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap shrink-0">
                        {timeStr}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
