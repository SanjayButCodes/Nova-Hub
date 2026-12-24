import { useEffect, useId, useState, type CSSProperties } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import type { Esp32HardwareConfig } from '../types/hub';
import { Switch } from './Switch';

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

function SliderRow({
  label,
  valueText,
  min,
  max,
  step,
  value,
  disabled,
  onChange,
  onCommit,
}: {
  label: string;
  valueText: string;
  min: number;
  max: number;
  step: number;
  value: number;
  disabled: boolean;
  onChange: (next: number) => void;
  onCommit: () => void;
}) {
  const labelId = useId();
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div className={`transition-opacity duration-300 ${disabled ? 'opacity-60' : ''}`}>
      <div className="flex items-baseline justify-between gap-3">
        <span id={labelId} className="min-w-0 text-sm font-medium text-slate-900">
          {label}
        </span>
        <span className="shrink-0 text-xs font-semibold tabular-nums text-slate-700">{valueText}</span>
      </div>
      <input
        type="range"
        aria-labelledby={labelId}
        aria-valuetext={valueText}
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        className="nova-range"
        style={{ '--nova-range-pct': `${pct}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={onCommit}
        onKeyUp={onCommit}
        onBlur={onCommit}
      />
    </div>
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
  const setValue = (key: 'soundVolumePct' | 'focusVolumePct' | 'reminderLeadMinutes') => (next: number) =>
    setDraft((prev) => ({ ...prev, [key]: next }));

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
            className={`flex min-h-[56px] items-center justify-between gap-3 py-2.5 transition-opacity duration-300 ${muted ? 'opacity-60' : ''}`}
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

      <div className="flex flex-col gap-4 border-t border-slate-200/60 pt-3.5">
        <SliderRow
          label="Cue volume"
          valueText={`${draft.soundVolumePct}%`}
          min={10}
          max={100}
          step={5}
          value={draft.soundVolumePct}
          disabled={muted}
          onChange={setValue('soundVolumePct')}
          onCommit={saveIfChanged}
        />
        <SliderRow
          label="Focus volume"
          valueText={`${draft.focusVolumePct}%`}
          min={5}
          max={100}
          step={5}
          value={draft.focusVolumePct}
          disabled={muted || !draft.soundFocus}
          onChange={setValue('focusVolumePct')}
          onCommit={saveIfChanged}
        />
        <SliderRow
          label="Remind me before meetings"
          valueText={`${draft.reminderLeadMinutes} min`}
          min={1}
          max={30}
          step={1}
          value={draft.reminderLeadMinutes}
          disabled={muted || !draft.soundReminders}
          onChange={setValue('reminderLeadMinutes')}
          onCommit={saveIfChanged}
        />
      </div>
    </section>
  );
}
