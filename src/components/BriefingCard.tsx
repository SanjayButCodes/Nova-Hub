import { useEffect, useRef, useState } from 'react';
import {
  CloudOff,
  CloudSun,
  Crosshair,
  Droplets,
  MapPin,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import type { BriefingData, UserLocationPref } from '../types/hub';
import { formatShortClock } from '../utils/deskLogic';
import { describeAge } from '../utils/friendlyError';
import { BRIEFING_REFRESH_COOLDOWN_MS, cooldownSecondsLeft } from '../utils/today';
import { AnchoredPopover } from './AnchoredPopover';
import { AnimatedNumber } from './AnimatedNumber';
import { useMotionAllowed } from './motion';

/** Types a new AI summary out letter by letter; shows it at once when motion is off or the text is the same. */
function useRevealedText(text: string | undefined, animate: boolean, resetKey: string): string {
  const [shown, setShown] = useState(text ?? '');
  const lastKey = useRef(resetKey);

  useEffect(() => {
    const full = text ?? '';
    if (!animate || lastKey.current === resetKey) {
      lastKey.current = resetKey;
      setShown(full);
      return;
    }
    lastKey.current = resetKey;
    let i = 0;
    setShown('');
    const step = Math.max(1, Math.ceil(full.length / 90));
    const timer = window.setInterval(() => {
      i = Math.min(full.length, i + step);
      setShown(full.slice(0, i));
      if (i >= full.length) window.clearInterval(timer);
    }, 16);
    return () => window.clearInterval(timer);
  }, [text, animate, resetKey]);

  return shown;
}

interface BriefingCardProps {
  briefing: BriefingData;
  locationPref: UserLocationPref;
  onUpdateLocationPref: (
    next: UserLocationPref,
    origin?: { x: number; y: number },
  ) => void;
  onDetectGpsLocation: (origin?: { x: number; y: number }) => void;
  onRefreshBriefing: (origin?: { x: number; y: number }) => void;
  isRefreshing?: boolean;
  error?: string | null;
  /** When Refresh was last used anywhere in the app; the wait between taps is shared with Settings. */
  lastRefreshTapMs: number | null;
}

export function BriefingCard({
  briefing,
  locationPref,
  onUpdateLocationPref,
  onDetectGpsLocation,
  onRefreshBriefing,
  isRefreshing = false,
  error = null,
  lastRefreshTapMs: lastTapMs,
}: BriefingCardProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cityInput, setCityInput] = useState(locationPref.city);
  const [needsInput, setNeedsInput] = useState(locationPref.needs);
  const popoverRef = useRef<HTMLDivElement>(null);
  const motionAllowed = useMotionAllowed();
  const [clockMs, setClockMs] = useState(() => Date.now());
  const revealedSummary = useRevealedText(
    briefing.summaryLine,
    motionAllowed && briefing.source === 'ai',
    briefing.id,
  );

  // One tick every few seconds is enough for "3 min ago"; it runs faster only while the cooldown counts down.
  const cooldownLeft = cooldownSecondsLeft(lastTapMs, clockMs, BRIEFING_REFRESH_COOLDOWN_MS);
  const cooling = cooldownLeft > 0;
  useEffect(() => {
    const timer = window.setInterval(() => setClockMs(Date.now()), cooling ? 1000 : 15_000);
    return () => window.clearInterval(timer);
  }, [cooling]);

  useEffect(() => {
    setCityInput(locationPref.city);
    setNeedsInput(locationPref.needs);
  }, [locationPref.city, locationPref.needs]);

  useEffect(() => {
    if (!settingsOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Element;
      if (popoverRef.current && !popoverRef.current.contains(target) && !target.closest?.('[data-popover-portal]')) {
        setSettingsOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSettingsOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [settingsOpen]);

  const updatedTime = new Date(briefing.updatedAt);
  const updatedValid = !Number.isNaN(updatedTime.getTime());
  const updatedLabel = updatedValid ? formatShortClock(updatedTime) : 'Just now';
  const updatedAgo = updatedValid
    ? describeAge((clockMs - updatedTime.getTime()) / 1000)
    : null;

  const handleSavePrefs = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const btn = e.currentTarget.querySelector<HTMLElement>('button[type="submit"]');
    const rect = btn?.getBoundingClientRect();
    const origin = rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : undefined;
    const trimmedCity = cityInput.trim();
    const trimmedNeeds = needsInput.trim();
    onUpdateLocationPref(
      {
        ...locationPref,
        mode: trimmedCity ? 'city' : locationPref.mode,
        city: trimmedCity,
        needs: trimmedNeeds || locationPref.needs,
      },
      origin,
    );
    setSettingsOpen(false);
  };

  return (
    <section
      aria-labelledby="briefing-heading"
      className="liquid-glass animate-card-in animate-delay-1 relative flex flex-col rounded-3xl p-5"
    >
      <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-200/60">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2
              id="briefing-heading"
              className="text-base font-semibold text-slate-900 tracking-tight"
            >
              Daily Briefing
            </h2>
            {briefing.source === 'ai' && (
              <span className="rounded-md bg-blue-50/90 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-blue-700">
                Smart
              </span>
            )}
          </div>

          <div ref={popoverRef} className="relative mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-slate-600">
            <button
              type="button"
              onClick={() => setSettingsOpen((prev) => !prev)}
              aria-expanded={settingsOpen}
              aria-label="Edit location and briefing preferences"
              className="inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 -ml-1.5 font-medium text-slate-700 transition-colors hover:bg-white/75 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              <MapPin className="h-3 w-3 text-blue-700 shrink-0" aria-hidden="true" />
              <span className="truncate max-w-[165px]">
                {briefing.weather?.location || 'Locating...'}
              </span>
              <SlidersHorizontal className="h-3 w-3 text-slate-500 shrink-0" aria-hidden="true" />
            </button>
            <span aria-hidden="true" className="hidden text-slate-300 sm:inline">
              ·
            </span>
            <span className="tabular-nums">
              Updated {updatedLabel}
              {updatedAgo && updatedAgo !== 'just now' ? ` (${updatedAgo})` : ''}
            </span>

            {settingsOpen && (
              <AnchoredPopover anchorRef={popoverRef} width={288}>
              <form
                onSubmit={handleSavePrefs}
                className="liquid-popover animate-origin-menu origin-top-left w-full rounded-2xl p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="briefing-city-input"
                    className="text-xs font-semibold text-slate-800"
                  >
                    City
                  </label>
                  <button
                    type="button"
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      setCityInput('');
                      onDetectGpsLocation({
                        x: rect.left + rect.width / 2,
                        y: rect.top + rect.height / 2,
                      });
                      setSettingsOpen(false);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-50/90 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
                  >
                    <Crosshair className="h-3 w-3" aria-hidden="true" />
                    <span>Use GPS</span>
                  </button>
                </div>

                <input
                  id="briefing-city-input"
                  type="text"
                  value={cityInput}
                  onChange={(e) => setCityInput(e.target.value)}
                  placeholder="Auto via GPS or type city"
                  className="mt-1.5 min-h-[38px] w-full rounded-xl border border-slate-200/90 bg-white/85 px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />

                <label
                  htmlFor="briefing-needs-input"
                  className="mt-3 block text-xs font-semibold text-slate-800"
                >
                  Daily priorities &amp; tips focus
                </label>
                <input
                  id="briefing-needs-input"
                  type="text"
                  value={needsInput}
                  onChange={(e) => setNeedsInput(e.target.value)}
                  placeholder="e.g. hydration, focus blocks, posture"
                  className="mt-1.5 min-h-[38px] w-full rounded-xl border border-slate-200/90 bg-white/85 px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />

                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(false)}
                    className="min-h-[34px] rounded-xl px-3 text-xs font-medium text-slate-600 hover:bg-slate-100"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="min-h-[34px] rounded-xl bg-slate-900 px-3.5 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    Save
                  </button>
                </div>
              </form>
              </AnchoredPopover>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setClockMs(Date.now());
            onRefreshBriefing({
              x: rect.left + rect.width / 2,
              y: rect.top + rect.height / 2,
            });
          }}
          disabled={isRefreshing || cooldownLeft > 0}
          aria-label={
            cooldownLeft > 0
              ? `Refresh daily briefing, available in ${cooldownLeft} seconds`
              : 'Refresh daily briefing'
          }
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-white/75 px-3 text-xs font-medium text-slate-700 transition-transform hover:bg-white hover:text-slate-900 active:scale-95 disabled:opacity-60 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span className="tabular-nums">{cooldownLeft > 0 && !isRefreshing ? `${cooldownLeft}s` : 'Refresh'}</span>
        </button>
      </div>

      {/* Live Weather Readout */}
      {briefing.weather ? (
        <div className="liquid-glass-subtle mt-3.5 flex items-center justify-between gap-4 rounded-2xl p-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/85 text-slate-800 shadow-xs">
              <CloudSun className="animate-float-gentle h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums leading-none">
                <AnimatedNumber value={briefing.weather.tempC} />°C
              </p>
              <p className="mt-1 text-xs font-medium text-slate-600">
                {briefing.weather.condition}
              </p>
            </div>
          </div>

          <div className="text-right font-mono text-xs text-slate-600 tabular-nums">
            <p>
              H {briefing.weather.highC}° · L {briefing.weather.lowC}°
            </p>
            <p className="mt-1 text-slate-500">
              Wind {briefing.weather.windKmh} km/h
              {typeof briefing.weather.precipChancePct === 'number' &&
              briefing.weather.precipChancePct > 0
                ? ` · Rain ${briefing.weather.precipChancePct}%`
                : ''}
            </p>
          </div>
        </div>
      ) : error ? (
        <div className="liquid-glass-subtle mt-3.5 flex min-h-[68px] items-center gap-3 rounded-2xl p-3.5 text-xs text-slate-700">
          <CloudOff className="h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
          <span>Weather is not available right now. Tap Refresh to try again.</span>
        </div>
      ) : (
        <div
          className="liquid-glass-subtle mt-3.5 flex h-[68px] items-center justify-between gap-4 rounded-2xl p-3.5"
          aria-busy="true"
          aria-label="Loading local weather"
        >
          <div className="flex items-center gap-3">
            <div className="skeleton h-10 w-10 rounded-xl" />
            <div className="space-y-2">
              <div className="skeleton h-5 w-16 rounded-md" />
              <div className="skeleton h-3 w-20 rounded-md" />
            </div>
          </div>
          <div className="space-y-2">
            <div className="skeleton h-3 w-24 rounded-md" />
            <div className="skeleton ml-auto h-3 w-16 rounded-md" />
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-3 rounded-2xl border border-amber-200/80 bg-amber-50/85 px-3.5 py-2.5 text-xs text-amber-900"
        >
          {error}
        </div>
      )}

      {/* AI Briefing Summary & Highlights */}
      {briefing.summaryLine && (
        <p className="mt-3.5 text-sm font-medium text-slate-900 leading-snug">
          <span className="sr-only">{briefing.summaryLine}</span>
          <span aria-hidden="true">{revealedSummary}</span>
        </p>
      )}

      {briefing.highlights.length > 0 ? (
        <ul
          aria-label="Daily highlights"
          className="mt-2.5 space-y-2 text-sm text-slate-700 leading-snug"
        >
          {briefing.highlights.map((highlight, idx) => (
            <li key={idx} className="flex items-start gap-2.5">
              <span
                aria-hidden="true"
                className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-600/70"
              />
              <span>{highlight}</span>
            </li>
          ))}
        </ul>
      ) : (
        !error && (
          isRefreshing || briefing.source === 'loading' ? (
            <div className="mt-3.5 space-y-2.5" aria-busy="true" aria-label="Loading briefing">
              <div className="skeleton h-4 w-11/12 rounded-md" />
              <div className="skeleton h-4 w-3/4 rounded-md" />
              <div className="skeleton h-4 w-2/3 rounded-md" />
            </div>
          ) : (
            <p className="mt-3 text-xs text-slate-600">Nothing to brief you on yet.</p>
          )
        )
      )}

      {/* Practical Tips (Hydration, Pacing, Breaks) */}
      {briefing.tips.length > 0 && (
        <div className="mt-3.5 border-t border-slate-200/60 pt-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Practical Tips
          </p>
          <ul aria-label="Practical tips" className="mt-2 space-y-1.5">
            {briefing.tips.map((tip, idx) => (
              <li
                key={idx}
                className="flex items-start gap-2 rounded-xl bg-white/60 px-3 py-2 text-xs text-slate-700 leading-snug"
              >
                <Droplets
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-700"
                  aria-hidden="true"
                />
                <span>{tip}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
