import { useEffect, useState, type FormEvent, type MouseEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Eye,
  EyeOff,
  Link2,
  Plus,
  Radio,
  RefreshCw,
  Send,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  Esp32HardwareConfig,
  HotspotConfig,
  HotspotRedirectMode,
  NovaDeviceStatus,
  WifiNetworkEntry,
} from '../types/hub';
import {
  addWifiNetworkEntry,
  formatShortClock,
  normalizeWifiPriorities,
  setWifiNetworkPriority,
  validateHotspotRedirectUrl,
} from '../utils/deskLogic';
import { EmptyState } from './EmptyState';

const REDIRECT_OPTIONS: Array<{ mode: HotspotRedirectMode; title: string; hint: string }> = [
  {
    mode: 'default',
    title: 'Default redirection',
    hint: "Phones open the Nova's own page. It is stored on the Nova, so it works with no internet.",
  },
  {
    mode: 'custom',
    title: 'Custom link',
    hint: 'Phones are sent to a web address you choose. They need internet to open it.',
  },
  {
    mode: 'none',
    title: 'No redirection',
    hint: 'Nothing opens by itself. Phones just join the network.',
  },
];

interface NovaConnectivityCardProps {
  status: NovaDeviceStatus;
  wifiNetworks: WifiNetworkEntry[];
  hotspotConfig: HotspotConfig;
  esp32Config: Esp32HardwareConfig;
  onUpdateWifiNetworks: (next: WifiNetworkEntry[]) => void;
  onSendWifiPriorityList: (
    networks: WifiNetworkEntry[],
    origin?: { x: number; y: number },
  ) => void;
  onToggleHotspotMode: (
    config: HotspotConfig,
    enabled: boolean,
    origin?: { x: number; y: number },
  ) => void;
  onSaveWatchdogConfig: (
    next: Esp32HardwareConfig,
    origin?: { x: number; y: number },
  ) => void;
  onRefreshDeviceStatus: () => void;
}

function getButtonOrigin(btn: HTMLElement | null): { x: number; y: number } | undefined {
  if (!btn) return undefined;
  const rect = btn.getBoundingClientRect();
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  };
}

export function NovaConnectivityCard({
  status,
  wifiNetworks,
  hotspotConfig,
  esp32Config,
  onUpdateWifiNetworks,
  onSendWifiPriorityList,
  onToggleHotspotMode,
  onSaveWatchdogConfig,
  onRefreshDeviceStatus,
}: NovaConnectivityCardProps) {
  const [newSsid, setNewSsid] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [wifiError, setWifiError] = useState<string | null>(null);
  const [wifiSentNotice, setWifiSentNotice] = useState<string | null>(null);
  const [confirmSendWifi, setConfirmSendWifi] = useState(false);

  const [hotspotSsid, setHotspotSsid] = useState(hotspotConfig.ssid);
  const [hotspotPassword, setHotspotPassword] = useState(hotspotConfig.password);
  const [showHotspotPass, setShowHotspotPass] = useState(false);
  const [hotspotRedirect, setHotspotRedirect] = useState(hotspotConfig.redirectUrl);
  const [hotspotRedirectMode, setHotspotRedirectMode] = useState<HotspotRedirectMode>(hotspotConfig.redirectMode);
  const [hotspotError, setHotspotError] = useState<string | null>(null);

  const [watchdogDraft, setWatchdogDraft] = useState<Esp32HardwareConfig>(esp32Config);
  const [watchdogSaved, setWatchdogSaved] = useState(false);

  useEffect(() => {
    setWatchdogDraft(esp32Config);
  }, [esp32Config]);

  useEffect(() => {
    if (!watchdogSaved) return;
    const t = window.setTimeout(() => setWatchdogSaved(false), 1600);
    return () => window.clearTimeout(t);
  }, [watchdogSaved]);

  const handleAddWifi = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const res = addWifiNetworkEntry(wifiNetworks, newSsid, newPassword);
    if (res.error) {
      setWifiError(res.error);
      return;
    }
    setWifiError(null);
    onUpdateWifiNetworks(res.networks);
    setNewSsid('');
    setNewPassword('');
  };

  const handleRemoveWifi = (id: string) => {
    const filtered = normalizeWifiPriorities(
      wifiNetworks.filter((item) => item.id !== id),
    );
    onUpdateWifiNetworks(filtered);
  };

  const handlePriorityChange = (id: string, nextPriority: number) => {
    onUpdateWifiNetworks(setWifiNetworkPriority(wifiNetworks, id, nextPriority));
  };

  const handleSendWifiList = (e: MouseEvent<HTMLButtonElement>) => {
    if (wifiNetworks.length === 0) {
      setWifiError('Add at least one Wi-Fi network before sending to Nova.');
      setConfirmSendWifi(false);
      return;
    }
    setWifiError(null);
    setConfirmSendWifi(false);
    onSendWifiPriorityList(wifiNetworks, getButtonOrigin(e.currentTarget));
    setWifiSentNotice(`Sent ${wifiNetworks.length} Wi-Fi network(s) to Nova`);
    window.setTimeout(() => setWifiSentNotice(null), 2400);
  };

  const handleHotspotSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const cleanSsid = hotspotSsid.trim();
    if (!cleanSsid) {
      setHotspotError('Enter a Hotspot name.');
      return;
    }
    if (hotspotPassword.length > 0 && hotspotPassword.length < 8) {
      setHotspotError('Hotspot password must be at least 8 characters, or empty for no password.');
      return;
    }
    const urlCheck =
      hotspotRedirectMode === 'custom' ? validateHotspotRedirectUrl(hotspotRedirect) : { url: '', error: null };
    if (hotspotRedirectMode === 'custom' && !urlCheck.error && !urlCheck.url) {
      setHotspotError('Enter the link phones should open, or choose another option.');
      return;
    }
    if (urlCheck.error) {
      setHotspotError(urlCheck.error);
      return;
    }
    setHotspotError(null);
    const submitBtn = e.currentTarget.querySelector<HTMLElement>('button[type="submit"]');
    onToggleHotspotMode(
      {
        ssid: cleanSsid,
        password: hotspotPassword,
        redirectMode: hotspotRedirectMode,
        redirectUrl: urlCheck.url,
      },
      true,
      getButtonOrigin(submitBtn),
    );
    setHotspotPassword('');
  };

  const handleWatchdogSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const submitBtn = e.currentTarget.querySelector<HTMLElement>('button[type="submit"]');
    onSaveWatchdogConfig(watchdogDraft, getButtonOrigin(submitBtn));
    setWatchdogSaved(true);
  };

  // A hotspot started from the app runs next to the home Wi-Fi; only the setup hotspot drops it.
  const wifiOffForHotspot = status.hotspotMode && !status.wifiConnected;

  const wifiLabel = wifiOffForHotspot
    ? 'Wi-Fi Off (Hotspot)'
    : status.bluetoothMode
      ? 'Wi-Fi Off (Bluetooth)'
      : status.connectedWifi
        ? status.connectedWifi
        : status.pendingWifiSsid
          ? `Connecting to ${status.pendingWifiSsid}...`
          : 'Not connected';

  const lastEventClock = status.lastEventAt
    ? formatShortClock(new Date(status.lastEventAt))
    : null;

  return (
    <div className="mx-auto grid max-w-[1380px] grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-12 items-start">
      {/* Left Column: Multi-Wi-Fi Priority + Auto-Reconnect & Watchdog */}
      <div className="flex flex-col gap-4 sm:gap-5 lg:col-span-7">
        <section
          aria-labelledby="nova-wifi-heading"
          className="liquid-glass animate-card-in flex flex-col rounded-3xl p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-slate-200/60">
            <div className="flex items-center gap-2">
              {status.bluetoothMode || wifiOffForHotspot ? (
                <WifiOff className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
              ) : (
                <Wifi
                  className={`h-4 w-4 shrink-0 ${
                    status.connectedWifi ? 'text-emerald-700' : 'text-slate-700'
                  }`}
                  aria-hidden="true"
                />
              )}
              <h2
                id="nova-wifi-heading"
                className="text-base font-semibold text-slate-900 tracking-tight"
              >
                Nova Wi-Fi &amp; Priority
              </h2>
            </div>

            <span
              data-testid="nova-wifi-status"
              className={`max-w-[200px] truncate text-xs font-medium ${
                status.bluetoothMode || wifiOffForHotspot
                  ? 'text-slate-600'
                  : status.connectedWifi
                    ? 'text-emerald-800'
                    : 'text-slate-600'
              }`}
            >
              {wifiLabel}
            </span>
          </div>

          <form onSubmit={handleAddWifi} className="mt-4 space-y-2.5" noValidate>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label htmlFor="nova-wifi-ssid" className="block text-xs font-medium text-slate-700">
                  Wi-Fi Name (SSID)
                </label>
                <input
                  id="nova-wifi-ssid"
                  type="text"
                  value={newSsid}
                  onChange={(e) => {
                    setNewSsid(e.target.value);
                    if (wifiError) setWifiError(null);
                  }}
                  placeholder="Home_5G"
                  maxLength={64}
                  autoComplete="off"
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-white/85 bg-white/85 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="nova-wifi-password" className="block text-xs font-medium text-slate-700">
                  Password
                </label>
                <div className="relative mt-1">
                  <input
                    id="nova-wifi-password"
                    type={showNewPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Wi-Fi password"
                    maxLength={128}
                    autoComplete="new-password"
                    className="min-h-[42px] w-full rounded-xl border border-white/85 bg-white/85 pl-3 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:text-slate-800"
                  >
                    {showNewPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            </div>

            <button
              type="submit"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white/85 px-3.5 text-xs font-semibold text-slate-800 border border-white transition-transform hover:bg-white active:scale-95"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add Network</span>
            </button>
          </form>

          <div className="mt-4">
            {wifiNetworks.length === 0 ? (
              <EmptyState
                className=""
                icon={<Wifi className="h-4 w-4" aria-hidden="true" />}
                title="No Wi-Fi networks yet"
                hint="Add your home Wi-Fi above. The Nova tries the networks in this order."
              />
            ) : (
              <ul aria-label="Saved Wi-Fi priority list" className="divide-y divide-slate-200/60">
                {wifiNetworks.map((net, idx) => {
                  const isConnected =
                    Boolean(status.connectedWifi) &&
                    status.connectedWifi!.toLowerCase() === net.ssid.toLowerCase();
                  return (
                    <li
                      key={net.id}
                      className="flex flex-wrap items-center justify-between gap-2.5 py-2.5 first:pt-0 last:pb-0"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <label htmlFor={`priority-${net.id}`} className="sr-only">
                          Priority for {net.ssid}
                        </label>
                        <select
                          id={`priority-${net.id}`}
                          value={net.priority}
                          onChange={(e) =>
                            handlePriorityChange(net.id, Number(e.target.value))
                          }
                          className="h-8 rounded-lg border border-slate-200/80 bg-white/90 px-2 font-mono text-xs font-semibold text-slate-800 focus:border-blue-600 focus:outline-none"
                        >
                          {wifiNetworks.map((_, rankIdx) => (
                            <option key={rankIdx + 1} value={rankIdx + 1}>
                              #{rankIdx + 1}
                            </option>
                          ))}
                        </select>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium text-slate-900">
                              {net.ssid}
                            </span>
                            {isConnected && (
                              <span className="text-[11px] font-semibold text-emerald-700">
                                Connected
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500">
                            {net.password ? 'Password ready' : 'Needs password'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handlePriorityChange(net.id, net.priority - 1)}
                          aria-label={`Move ${net.ssid} higher priority`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 hover:bg-white disabled:opacity-35"
                        >
                          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === wifiNetworks.length - 1}
                          onClick={() => handlePriorityChange(net.id, net.priority + 1)}
                          aria-label={`Move ${net.ssid} lower priority`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 hover:bg-white disabled:opacity-35"
                        >
                          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveWifi(net.id)}
                          aria-label={`Remove ${net.ssid}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50/80 hover:text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <p className="mt-3 text-[11px] text-slate-500">
            Leave a password empty to keep the password already saved on the Nova for the
            same network name.
          </p>

          {wifiError && (
            <p role="alert" className="mt-3 text-xs font-medium text-red-700">
              {wifiError}
            </p>
          )}

          {wifiSentNotice && !wifiError && (
            <p className="mt-3 text-xs font-medium text-emerald-700">{wifiSentNotice}</p>
          )}

          {confirmSendWifi ? (
            <div role="alertdialog" aria-label="Confirm sending the Wi-Fi list" className="mt-4 flex flex-col gap-2.5 rounded-2xl bg-amber-50/90 p-3.5">
              <p className="text-xs font-medium leading-snug text-amber-900">
                Replace the Wi-Fi list on your Nova with {wifiNetworks.length}{' '}
                {wifiNetworks.length === 1 ? 'network' : 'networks'}? The Nova tries them in this order and may
                briefly disconnect while it switches. A network left without a password keeps the one the Nova already has.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleSendWifiList}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-amber-700 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-amber-800"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Send to Nova</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmSendWifi(false)}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl bg-white/85 px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-white"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmSendWifi(true)}
              disabled={status.bluetoothMode || wifiOffForHotspot || wifiNetworks.length === 0}
              className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-2xl bg-slate-900 px-4 text-xs font-semibold text-white transition-all hover:bg-slate-800 active:scale-[0.99] disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Send Wi-Fi List to Nova</span>
            </button>
          )}
        </section>

        {/* Auto-Reconnect & Watchdog (inside Connectivity) */}
        <section
          aria-labelledby="nova-watchdog-heading"
          className="liquid-glass animate-card-in animate-delay-1 flex flex-col rounded-3xl p-5"
        >
          <form onSubmit={handleWatchdogSubmit} className="space-y-4">
            <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-slate-200/60">
              <div className="flex items-center gap-2 min-w-0">
                <Clock className="h-4 w-4 shrink-0 text-slate-700" aria-hidden="true" />
                <h2
                  id="nova-watchdog-heading"
                  className="text-base font-semibold text-slate-900 tracking-tight"
                >
                  Auto-Reconnect &amp; Watchdog
                </h2>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={watchdogDraft.autoReconnect}
                aria-label="Toggle auto-reconnect and watchdog"
                onClick={() =>
                  setWatchdogDraft((prev) => ({
                    ...prev,
                    autoReconnect: !prev.autoReconnect,
                  }))
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-200 ${
                  watchdogDraft.autoReconnect ? 'bg-blue-700' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform duration-200 ${
                    watchdogDraft.autoReconnect ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-slate-700">NTP Server</span>
                <input
                  type="text"
                  value={watchdogDraft.ntpServer}
                  maxLength={64}
                  onChange={(e) =>
                    setWatchdogDraft((prev) => ({
                      ...prev,
                      ntpServer: e.target.value,
                    }))
                  }
                  className="min-h-[42px] rounded-xl border border-white/85 bg-white/85 px-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-slate-700">Watchdog Timeout</span>
                <select
                  value={watchdogDraft.watchdogTimeoutSeconds}
                  onChange={(e) =>
                    setWatchdogDraft((prev) => ({
                      ...prev,
                      watchdogTimeoutSeconds: Number(e.target.value),
                    }))
                  }
                  className="min-h-[42px] rounded-xl border border-white/85 bg-white/85 px-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
                >
                  <option value={15}>15 seconds</option>
                  <option value={30}>30 seconds</option>
                  <option value={60}>60 seconds</option>
                  <option value={120}>120 seconds</option>
                </select>
              </label>
            </div>

            <button
              type="submit"
              className={`flex min-h-[42px] w-full items-center justify-center rounded-2xl px-4 text-xs font-semibold text-white transition-all active:scale-[0.99] ${
                watchdogSaved
                  ? 'bg-emerald-700 hover:bg-emerald-800'
                  : 'bg-blue-700 hover:bg-blue-800'
              }`}
            >
              {watchdogSaved ? 'Saved to Nova' : 'Save Watchdog Settings'}
            </button>
          </form>
        </section>
      </div>

      {/* Right Column: Hotspot Mode */}
      <div className="flex flex-col gap-4 sm:gap-5 lg:col-span-5">
        <section
          aria-labelledby="nova-hotspot-heading"
          className="liquid-glass animate-card-in animate-delay-1 flex flex-col rounded-3xl p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-slate-200/60">
            <div className="flex items-center gap-2">
              <Radio
                className={`h-4 w-4 shrink-0 ${
                  status.hotspotMode ? 'text-amber-700' : 'text-slate-700'
                }`}
                aria-hidden="true"
              />
              <h2
                id="nova-hotspot-heading"
                className="text-base font-semibold text-slate-900 tracking-tight"
              >
                Hotspot Mode
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <span
                data-testid="nova-hotspot-status"
                className={`text-xs font-medium ${
                  status.hotspotMode ? 'text-amber-800' : 'text-slate-600'
                }`}
              >
                {status.hotspotMode
                  ? `Hosting ${status.hotspotSsid || 'Nova-Hub'}`
                  : 'Off'}
              </span>
              {lastEventClock && (
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  {lastEventClock}
                </span>
              )}
              <button
                type="button"
                onClick={onRefreshDeviceStatus}
                aria-label="Refresh Nova connectivity status"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-2xl bg-white/80 text-slate-700 transition-transform hover:bg-white hover:text-slate-900 active:scale-95"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <form onSubmit={handleHotspotSubmit} className="mt-4 space-y-3" noValidate>
            <div>
              <label htmlFor="nova-hotspot-ssid" className="block text-xs font-medium text-slate-700">
                Hotspot Name
              </label>
              <input
                id="nova-hotspot-ssid"
                type="text"
                value={hotspotSsid}
                onChange={(e) => {
                  setHotspotSsid(e.target.value);
                  if (hotspotError) setHotspotError(null);
                }}
                placeholder="Nova-Hub"
                maxLength={32}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-white/85 bg-white/85 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="nova-hotspot-pass" className="block text-xs font-medium text-slate-700">
                Hotspot Password
              </label>
              <div className="relative mt-1">
                <input
                  id="nova-hotspot-pass"
                  type={showHotspotPass ? 'text' : 'password'}
                  value={hotspotPassword}
                  onChange={(e) => {
                    setHotspotPassword(e.target.value);
                    if (hotspotError) setHotspotError(null);
                  }}
                  placeholder="Empty = no password (open)"
                  maxLength={64}
                  autoComplete="new-password"
                  className="min-h-[42px] w-full rounded-xl border border-white/85 bg-white/85 pl-3 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowHotspotPass((prev) => !prev)}
                  aria-label={showHotspotPass ? 'Hide hotspot password' : 'Show hotspot password'}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:text-slate-800"
                >
                  {showHotspotPass ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              <p className="mt-1 text-[11px] text-slate-500">
                {hotspotPassword.length === 0
                  ? 'Open hotspot: anyone nearby can join it. Type 8 or more characters to protect it. '
                  : 'Use 8 or more characters, or leave it empty for an open hotspot. '}
                The Nova stays on your Wi-Fi while the hotspot is on.
              </p>
            </div>

            <fieldset>
              <legend className="block text-xs font-medium text-slate-700">When a phone joins</legend>
              <div className="mt-1 grid gap-1.5">
                {REDIRECT_OPTIONS.map((option) => (
                  <label
                    key={option.mode}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2 transition-colors ${
                      hotspotRedirectMode === option.mode
                        ? 'border-blue-600 bg-white'
                        : 'border-white/85 bg-white/70 hover:bg-white/90'
                    }`}
                  >
                    <input
                      type="radio"
                      name="nova-hotspot-redirect-mode"
                      value={option.mode}
                      checked={hotspotRedirectMode === option.mode}
                      onChange={() => {
                        setHotspotRedirectMode(option.mode);
                        if (hotspotError) setHotspotError(null);
                      }}
                      className="mt-0.5 h-4 w-4 accent-blue-600"
                    />
                    <span>
                      <span className="block text-xs font-semibold text-slate-800">{option.title}</span>
                      <span className="block text-[11px] text-slate-500">{option.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            {hotspotRedirectMode === 'custom' && (
              <div>
                <label htmlFor="nova-hotspot-redirect" className="block text-xs font-medium text-slate-700">
                  Redirect link
                </label>
                <div className="relative mt-1">
                  <Link2
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500"
                    aria-hidden="true"
                  />
                  <input
                    id="nova-hotspot-redirect"
                    type="url"
                    value={hotspotRedirect}
                    onChange={(e) => {
                      setHotspotRedirect(e.target.value);
                      if (hotspotError) setHotspotError(null);
                    }}
                    placeholder="https://example.com"
                    maxLength={256}
                    className="min-h-[42px] w-full rounded-xl border border-white/85 bg-white/85 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {hotspotError && (
              <p role="alert" className="text-xs font-medium text-red-700">
                {hotspotError}
              </p>
            )}

            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-2xl bg-slate-900 px-4 text-xs font-semibold text-white transition-all hover:bg-slate-800 active:scale-[0.98]"
              >
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{status.hotspotMode ? 'Update Hotspot' : 'Start Hotspot'}</span>
              </button>

              {status.hotspotMode && (
                <button
                  type="button"
                  onClick={(e: MouseEvent<HTMLButtonElement>) =>
                    onToggleHotspotMode(
                      {
                        ssid: hotspotSsid.trim() || 'Nova-Hub',
                        password: '',
                        redirectMode: hotspotRedirectMode,
                        redirectUrl: hotspotRedirect.trim(),
                      },
                      false,
                      getButtonOrigin(e.currentTarget),
                    )
                  }
                  className="inline-flex min-h-[44px] items-center rounded-2xl bg-white/85 px-3.5 text-xs font-semibold text-slate-800 transition-transform hover:bg-white active:scale-95"
                >
                  Stop
                </button>
              )}
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
