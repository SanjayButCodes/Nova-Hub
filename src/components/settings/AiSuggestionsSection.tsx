import { useEffect, useRef, useState } from 'react';
import { RefreshCw, RotateCcw } from 'lucide-react';
import {
  BRIEFING_PRESETS,
  clampBriefingPreferences,
  hasPhrase,
  MAX_BRIEFING_PREFERENCES,
  phraseWouldOverflow,
  togglePhrase,
} from '../../utils/briefingPrefs';
import { BRIEFING_REFRESH_COOLDOWN_MS, cooldownSecondsLeft } from '../../utils/today';
import { DARK_BUTTON, Panel, SMALL_BUTTON } from './primitives';

interface AiSuggestionsSectionProps {
  value: string;
  onChange: (next: string) => void;
  aiEnabled: boolean;
  isRefreshing: boolean;
  lastRefreshTapMs: number | null;
  onRefresh: () => void;
}

export function AiSuggestionsSection({
  value,
  onChange,
  aiEnabled,
  isRefreshing,
  lastRefreshTapMs,
  onRefresh,
}: AiSuggestionsSectionProps) {
  const [clockMs, setClockMs] = useState(() => Date.now());
  const [justRefreshed, setJustRefreshed] = useState(false);
  const wasRefreshing = useRef(false);

  const cooldownLeft = cooldownSecondsLeft(lastRefreshTapMs, clockMs, BRIEFING_REFRESH_COOLDOWN_MS);
  const cooling = cooldownLeft > 0;
  useEffect(() => {
    if (!cooling) return;
    const timer = window.setInterval(() => setClockMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [cooling]);

  useEffect(() => {
    if (isRefreshing) {
      wasRefreshing.current = true;
      setJustRefreshed(false);
    } else if (wasRefreshing.current) {
      wasRefreshing.current = false;
      setJustRefreshed(true);
    }
  }, [isRefreshing]);

  const remaining = MAX_BRIEFING_PREFERENCES - value.length;

  return (
    <div className="flex flex-col gap-3">
      <Panel className="flex flex-col gap-3">
        <label htmlFor="briefing-preferences" className="text-sm font-medium text-slate-900">
          What kind of suggestions do you want?
        </label>
        <textarea
          id="briefing-preferences"
          value={value}
          maxLength={MAX_BRIEFING_PREFERENCES}
          rows={5}
          onChange={(e) => onChange(clampBriefingPreferences(e.target.value))}
          aria-describedby="briefing-preferences-help briefing-preferences-count"
          placeholder="For example: I am studying for exams. Keep it short, remind me to drink water and take breaks."
          className="w-full min-w-0 resize-y rounded-xl border border-white/85 bg-white/85 px-3 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700"
        />
        <div className="flex items-start justify-between gap-3">
          <p id="briefing-preferences-help" className="text-xs text-slate-600">
            Saved automatically. Applies to your next briefing.
            {!aiEnabled && ' AI briefings are off on this server, so this will apply once a Gemini key is added.'}
          </p>
          <span
            id="briefing-preferences-count"
            className={`shrink-0 font-mono text-xs tabular-nums ${remaining <= 40 ? 'font-semibold text-amber-800' : 'text-slate-600'}`}
          >
            {value.length}/{MAX_BRIEFING_PREFERENCES}
          </span>
        </div>

        <div role="group" aria-label="Quick phrases" className="flex flex-wrap gap-2">
          {BRIEFING_PRESETS.map((phrase) => {
            const active = hasPhrase(value, phrase);
            return (
              <button
                key={phrase}
                type="button"
                aria-pressed={active}
                disabled={!active && phraseWouldOverflow(value, phrase)}
                onClick={() => onChange(togglePhrase(value, phrase))}
                className={`inline-flex min-h-[44px] items-center rounded-full px-3.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                  active ? 'border border-blue-700 bg-blue-700 text-white' : 'border border-slate-200/70 bg-white/85 text-slate-800 hover:bg-white'
                }`}
              >
                {phrase}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onChange('')}
            disabled={value === ''}
            className={SMALL_BUTTON}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing || cooling}
            className={DARK_BUTTON}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            {isRefreshing ? 'Refreshing...' : cooling ? `Refresh available in ${cooldownLeft}s` : 'Refresh briefing now'}
          </button>
        </div>
        <p aria-live="polite" className="min-h-[1rem] text-xs text-slate-600">
          {justRefreshed && !isRefreshing ? 'Briefing refreshed. See the Today screen and your Nova.' : ''}
        </p>
      </Panel>

      <p className="rounded-2xl bg-blue-50/70 px-4 py-3 text-xs leading-relaxed text-blue-900">
        Tip: the Nova screen shows about 280 plain ASCII characters of your briefing. Short, direct wishes work best, and
        emoji or accents will not show up on the LCD.
      </p>
    </div>
  );
}
