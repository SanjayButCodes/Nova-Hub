import { useEffect, useId, useState, type ChangeEvent } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import type { Esp32HardwareConfig } from '../types/hub';

export type SoundSettings = Pick<
  Esp32HardwareConfig,
  | 'soundEnabled'
  | 'soundClicks'
  | 'soundMessages'
  | 'soundReminders'
  | 'soundFocus'
  | 'soundTimer'
  | 'reminderLeadMinutes'
  | 'soundVolumePct'
  | 'focusVolumePct'
>;

interface NovaSoundsCardProps {
  config: Esp32HardwareConfig;
  onSave: (next: Esp32HardwareConfig, origin?: { x: number; y: number }) => void;
}

type SwitchKey = 'soundClicks' | 'soundMessages' | 'soundReminders' | 'soundFocus' | 'soundTimer';

const ROWS: { key: SwitchKey; title: string; hint: string }[] = [
  { key: 'soundClicks', title: 'Button clicks', hint: 'A soft tick when you press a Nova button.' },
  { key: 'soundMessages', title: 'Message ping', hint: 'A short ping when a message appears on the screen.' },
  { key: 'soundReminders', title: 'Meeting reminder', hint: 'A gentle chime shortly before a meeting.' },
  { key: 'soundFocus', title: 'Focus sound', hint: 'Quiet brown noise while a focus session runs.' },
  { key: 'soundTimer', title: 'Timer chime', hint: 'The chime when a focus or break ends.' },
];

function Switch({
  checked,
  label,
  disabled,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: (next: boolean, el: HTMLElement) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => onChange(!checked, e.currentTarget)}
      className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? 'bg-blue-700' : 'bg-slate-300'
      }`}
    >
      <span
        className={`inline-block h-6 w-6 transform rounded-full bg-white shadow-xs transition-transform duration-200 ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

function pickSounds(config: Esp32HardwareConfig): SoundSettings {
  return {
    soundEnabled: config.soundEnabled,
    soundClicks: config.soundClicks,
    soundMessages: config.soundMessages,
    soundReminders: config.soundReminders,
    soundFocus: config.soundFocus,
    soundTimer: config.soundTimer,
    reminderLeadMinutes: config.reminderLeadMinutes,
    soundVolumePct: config.soundVolumePct,
    focusVolumePct: config.focusVolumePct,
  };
}

export default function NovaSoundsCard({ config, onSave }: NovaSoundsCardProps) {
  const id = useId();
  const [draft, setDraft] = useState<SoundSettings>(() => pickSounds(config));

  useEffect(() => {
    setDraft(pickSounds(config));
  }, [config]);

  const commit = (next: SoundSettings, origin?: { x: number; y: number }) => {
    onSave({ ...config, ...next }, origin);
  };

  const toggle = (key: 'soundEnabled' | SwitchKey, value: boolean, el: HTMLElement) => {
    const next = { ...draft, [key]: value };
    setDraft(next);
    const rect = el.getBoundingClientRect();
    commit(next, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  };

  const muted = !draft.soundEnabled;
  const saveIfChanged = () => {
    const saved = pickSounds(config);
    if ((Object.keys(saved) as (keyof SoundSettings)[]).some((k) => saved[k] !== draft[k])) commit(draft);
  };
  const slider = (key: 'soundVolumePct' | 'focusVolumePct' | 'reminderLeadMinutes') => ({
    value: draft[key],
    onChange: (e: ChangeEvent<HTMLInputElement>) =>
      setDraft((prev) => ({ ...prev, [key]: Number(e.target.value) })),
    onPointerUp: saveIfChanged,
    onKeyUp: saveIfChanged,
    onBlur: saveIfChanged,
  });

  return (
    <section
      aria-labelledby={`${id}-sounds`}
      className="liquid-glass animate-card-in flex min-w-0 flex-col gap-3.5 rounded-3xl p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`${id}-sounds`} className="flex items-center gap-2 text-base font-semibold tracking-tight text-slate-900">
            {muted ? (
              <VolumeX className="h-4 w-4 shrink-0 text-slate-700" aria-hidden="true" />
            ) : (
              <Volume2 className="h-4 w-4 shrink-0 text-slate-700" aria-hidden="true" />
            )}
            Nova sounds
          </h3>
          <p className="mt-0.5 text-xs text-slate-600">
            {muted
              ? 'Muted. Only alarms and the timer ring.'
              : 'Little sounds from the speaker. Alarms always ring.'}
          </p>
          {muted && <p className="mt-0.5 text-[11px] text-slate-600">Muted: these apply once sounds are on.</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-[11px] font-medium text-slate-600">{muted ? 'Muted' : 'On'}</span>
          <Switch
            checked={draft.soundEnabled}
            label="Mute all sounds (alarms always ring)"
            onChange={(next, el) => toggle('soundEnabled', next, el)}
          />
        </div>
      </div>

      <ul className="flex flex-col divide-y divide-slate-200/60">
        {ROWS.map((row) => (
          <li
            key={row.key}
            className={`flex items-center justify-between gap-3 py-2.5 transition-opacity ${muted ? 'opacity-60' : ''}`}
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-900">{row.title}</p>
              <p className="text-[11px] text-slate-600">{row.hint}</p>
            </div>
            <Switch
              checked={draft[row.key]}
              label={row.title}
              onChange={(next, el) => toggle(row.key, next, el)}
            />
          </li>
        ))}
      </ul>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-slate-600">Cue volume: {draft.soundVolumePct}%</span>
          <input type="range" min={10} max={100} step={5} disabled={muted} className="accent-blue-700" {...slider('soundVolumePct')} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-slate-600">Focus volume: {draft.focusVolumePct}%</span>
          <input
            type="range"
            min={5}
            max={100}
            step={5}
            disabled={muted || !draft.soundFocus}
            className="accent-blue-700"
            {...slider('focusVolumePct')}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-slate-600">Remind me {draft.reminderLeadMinutes} min before</span>
          <input
            type="range"
            min={1}
            max={30}
            step={1}
            disabled={muted || !draft.soundReminders}
            className="accent-blue-700"
            {...slider('reminderLeadMinutes')}
          />
        </label>
      </div>
    </section>
  );
}
