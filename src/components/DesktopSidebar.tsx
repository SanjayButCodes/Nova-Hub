import { useState } from 'react';
import {
  Bluetooth,
  Calendar,
  CheckSquare,
  LayoutDashboard,
  Radio,
  Search,
  Settings,
  Timer,
  Wifi,
} from 'lucide-react';
import type { AuthUser, NovaDeviceStatus, NovaTab } from '../types/hub';
import { NovaLogo } from './NovaLogo';
import { StatusDot } from './StatusDot';

interface DesktopSidebarProps {
  user: AuthUser;
  activeTab: NovaTab;
  onSelectTab: (tab: NovaTab) => void;
  novaStatus: NovaDeviceStatus;
  novaArrivedKey?: number;
  animationsEnabled: boolean;
  onOpenSettings: () => void;
  onOpenQuickAdd: () => void;
}

const SIDEBAR_ITEMS: { id: NovaTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'schedule', label: 'Schedule' },
  { id: 'tasks', label: 'Tasks & Habits' },
  { id: 'essentials', label: 'Essentials' },
  { id: 'connectivity', label: 'Connectivity' },
  { id: 'device', label: 'Nova' },
];

export function DesktopSidebar({
  user,
  activeTab,
  onSelectTab,
  novaStatus,
  novaArrivedKey = 0,
  animationsEnabled,
  onOpenSettings,
  onOpenQuickAdd,
}: DesktopSidebarProps) {
  const [novaPressedKey, setNovaPressedKey] = useState(0);
  const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);

  const displayName = user.name || user.email.split('@')[0] || 'Account';

  const statusText = novaStatus.hotspotMode
    ? novaStatus.wifiConnected && novaStatus.isOnline
      ? 'Online + Hotspot'
      : 'Hotspot'
    : novaStatus.bluetoothMode
      ? 'Bluetooth'
      : novaStatus.isOnline
        ? 'Online'
        : 'Standby';

  return (
    <aside
      aria-label="Desktop navigation"
      className="hidden md:flex md:w-[244px] lg:w-[260px] shrink-0 sticky top-4 h-[calc(100vh-2rem)] flex-col justify-between rounded-3xl p-4 liquid-glass animate-card-in"
    >
      <div>
        {/* Brand Wordmark */}
        <a
          href="#top"
          className="inline-flex items-center gap-2.5 px-2.5 py-2 text-[17px] font-bold tracking-tight text-slate-900 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-700"
        >
          <NovaLogo className="h-[19px] w-auto text-slate-900" />
          <span>Nova Hub</span>
        </a>

        {/* Primary Desktop Rail Navigation */}
        <nav aria-label="Workspace views" className="mt-5 flex flex-col gap-1">
          {SIDEBAR_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'device') {
                    setNovaPressedKey((k) => k + 1);
                  }
                  onSelectTab(item.id);
                }}
                aria-current={isActive ? 'page' : undefined}
                className={`flex min-h-[44px] w-full items-center gap-3 rounded-2xl px-3.5 text-sm transition-all active:scale-[0.99] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                  isActive
                    ? 'liquid-pill text-blue-700 font-semibold'
                    : 'text-slate-600 font-medium hover:bg-white/55 hover:text-slate-900'
                }`}
              >
                {item.id === 'overview' && (
                  <LayoutDashboard className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                {item.id === 'schedule' && (
                  <Calendar className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                {item.id === 'tasks' && (
                  <CheckSquare className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                {item.id === 'essentials' && (
                  <Timer className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                {item.id === 'connectivity' && (
                  <Wifi className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                {item.id === 'device' && (
                  <span
                    data-nova-target="desktop-nova"
                    className="inline-flex w-5 items-center justify-center shrink-0"
                  >
                    <NovaLogo
                      showEyes
                      withLegs
                      animatedEyes={animationsEnabled}
                      arrivedKey={animationsEnabled ? novaArrivedKey : 0}
                      pressedKey={animationsEnabled ? novaPressedKey : 0}
                      className="h-[18px] w-auto"
                    />
                  </span>
                )}
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Device Readout, Animation Switch & Account */}
      <div className="border-t border-slate-200/60 pt-3.5 space-y-2.5">
        <div className="liquid-glass-subtle flex items-center justify-between gap-2 rounded-2xl px-3 py-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 truncate">
            {novaStatus.hotspotMode ? (
              <Radio className="h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
            ) : novaStatus.bluetoothMode ? (
              <Bluetooth className="h-3.5 w-3.5 shrink-0 text-blue-700" aria-hidden="true" />
            ) : (
              <Wifi
                className={`h-3.5 w-3.5 shrink-0 ${
                  novaStatus.isOnline ? 'text-emerald-700' : 'text-slate-500'
                }`}
                aria-hidden="true"
              />
            )}
            <StatusDot online={novaStatus.isOnline} />
            <span className="truncate">{statusText}</span>
          </span>
          <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
            {novaStatus.storedAlarmCount} alm
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenQuickAdd}
          aria-keyshortcuts="Control+K Meta+K"
          className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-2xl bg-white/55 px-3.5 text-xs font-medium text-slate-700 transition-colors hover:bg-white/85 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
        >
          <span className="inline-flex items-center gap-2">
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            Quick add
          </span>
          <kbd className="rounded-md border border-slate-200 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
            {isMac ? '\u2318K' : 'Ctrl K'}
          </kbd>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-haspopup="dialog"
          className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-2xl px-3.5 text-xs font-medium text-slate-700 transition-colors hover:bg-white/55 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
        >
          <span className="inline-flex min-w-0 items-center gap-2">
            <Settings className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{displayName}</span>
          </span>
          <span className="shrink-0 text-slate-500">Settings</span>
        </button>
      </div>
    </aside>
  );
}
