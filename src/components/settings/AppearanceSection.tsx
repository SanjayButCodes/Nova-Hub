import { Monitor, Moon, Sun } from 'lucide-react';
import { THEME_LABELS, type ThemePref } from '../../utils/theme';
import { Panel, Row, Switch } from './primitives';

const THEME_ICONS: Record<ThemePref, typeof Sun> = { auto: Monitor, light: Sun, dark: Moon };

interface AppearanceSectionProps {
  themePref: ThemePref;
  onThemePref: (pref: ThemePref) => void;
  animationsEnabled: boolean;
  onToggleAnimations: (enabled: boolean) => void;
}

export function AppearanceSection({
  themePref,
  onThemePref,
  animationsEnabled,
  onToggleAnimations,
}: AppearanceSectionProps) {
  return (
    <div className="flex flex-col gap-3">
      <Panel className="flex flex-col gap-3">
        <p className="text-sm font-medium text-slate-900">Theme</p>
        <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-200/60 p-1">
          {(Object.keys(THEME_LABELS) as ThemePref[]).map((pref) => {
            const Icon = THEME_ICONS[pref];
            const selected = themePref === pref;
            return (
              <button
                key={pref}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onThemePref(pref)}
                className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                  selected ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-700 hover:bg-white/50'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {THEME_LABELS[pref]}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-slate-600">Auto follows your device's light or dark setting.</p>
      </Panel>
      <Panel>
        <Row label="Plane animations" hint="Also respects your device's reduce-motion setting">
          <Switch checked={animationsEnabled} label="Plane animations" onChange={onToggleAnimations} />
        </Row>
      </Panel>
    </div>
  );
}
