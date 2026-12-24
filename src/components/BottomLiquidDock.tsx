import { useEffect, useRef, useState } from 'react';
import { CheckSquare, Sun, Timer, Wifi } from 'lucide-react';
import type { NovaTab } from '../types/hub';
import { NovaLogo } from './NovaLogo';
import { StatusDot } from './StatusDot';

interface BottomLiquidDockProps {
  activeTab: NovaTab;
  onSelectTab: (tab: NovaTab) => void;
  novaArrivedKey?: number;
  animationsEnabled?: boolean;
  /** The Nova checked in with the server recently. */
  novaOnline?: boolean;
}

// The short label is used on very narrow phones, where five full labels would overlap.
const TABS: { id: NovaTab; label: string; shortLabel: string }[] = [
  { id: 'overview', label: 'Today', shortLabel: 'Today' },
  { id: 'tasks', label: 'Tasks', shortLabel: 'Tasks' },
  { id: 'essentials', label: 'Essentials', shortLabel: 'Essentials' },
  { id: 'connectivity', label: 'Connectivity', shortLabel: 'Connect' },
  { id: 'device', label: 'Nova', shortLabel: 'Nova' },
];

export function BottomLiquidDock({
  activeTab,
  onSelectTab,
  novaArrivedKey = 0,
  animationsEnabled = true,
  novaOnline = false,
}: BottomLiquidDockProps) {
  const [squashKey, setSquashKey] = useState(0);
  const [novaPressedKey, setNovaPressedKey] = useState(0);
  const hasMountedRef = useRef(false);

  // The phone has no separate Schedule tab: the schedule sits on Today.
  const dockTab: NovaTab = activeTab === 'schedule' ? 'overview' : activeTab;

  const activeIndex = Math.max(
    0,
    TABS.findIndex((t) => t.id === dockTab),
  );

  useEffect(() => {
    // The pill only squashes when the tab changes, not on the first render.
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }
    setSquashKey((prev) => prev + 1);
  }, [dockTab]);

  return (
    <div data-bottom-dock className="keyboard-hide fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-0 right-0 z-40 pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] sm:px-6 pointer-events-none md:hidden">
      <div className="mx-auto flex max-w-lg items-center justify-center pointer-events-auto">
        <nav
          aria-label="Primary navigation"
          className="liquid-dock relative w-full rounded-full p-1.5"
        >
          <div className="relative grid grid-cols-5 items-center">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-1/5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{
                transform: `translateX(${activeIndex * 100}%)`,
              }}
            >
              <div
                key={squashKey}
                className="liquid-pill animate-pill-squash h-full w-full rounded-full"
              />
            </div>

            {TABS.map((tab) => {
              const isActive = dockTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    if (tab.id === 'device') {
                      setNovaPressedKey((k) => k + 1);
                    }
                    onSelectTab(tab.id);
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  aria-label={tab.label}
                  className={`relative z-10 flex min-h-[46px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-0.5 py-1 text-[10px] sm:text-[11px] font-medium press [--press-scale:0.94] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-700 ${
                    isActive
                      ? 'text-blue-700 font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.id === 'overview' && (
                    <Sun
                      className={`h-4 w-4 transition-transform duration-200 ${
                        isActive ? 'scale-110 stroke-[2.25]' : 'stroke-[1.85]'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                  {tab.id === 'tasks' && (
                    <CheckSquare
                      className={`h-4 w-4 transition-transform duration-200 ${
                        isActive ? 'scale-110 stroke-[2.25]' : 'stroke-[1.85]'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                  {tab.id === 'essentials' && (
                    <Timer
                      className={`h-4 w-4 transition-transform duration-200 ${
                        isActive ? 'scale-110 stroke-[2.25]' : 'stroke-[1.85]'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                  {tab.id === 'connectivity' && (
                    <Wifi
                      className={`h-4 w-4 transition-transform duration-200 ${
                        isActive ? 'scale-110 stroke-[2.25]' : 'stroke-[1.85]'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                  {tab.id === 'device' && (
                    <span
                      data-nova-target="bottom-nova"
                      className="relative inline-flex items-center justify-center"
                    >
                      <NovaLogo
                        showEyes
                        withLegs
                        animatedEyes={animationsEnabled}
                        arrivedKey={animationsEnabled ? novaArrivedKey : 0}
                        pressedKey={animationsEnabled ? novaPressedKey : 0}
                        className={`h-[22px] w-auto transition-transform duration-200 ${
                          isActive ? 'scale-110' : ''
                        }`}
                      />
                      {novaOnline && (
                        <StatusDot online className="absolute -right-2 -top-0.5" />
                      )}
                    </span>
                  )}
                  <span className="max-w-full truncate leading-none">
                    <span className="min-[380px]:hidden">{tab.shortLabel}</span>
                    <span className="hidden min-[380px]:inline">{tab.label}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}
