import { useEffect, useState, type FormEvent, type MouseEvent } from 'react';
import {
  Bell,
  BellOff,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Timer,
  Trash2,
  Volume2,
} from 'lucide-react';
import type {
  AlarmItem,
  AlarmTone,
  Esp32HardwareConfig,
  PomodoroPhase,
  PomodoroState,
} from '../types/hub';
import {
  ALARM_TONE_LABELS,
  clampPomodoroMinutes,
  formatDisplayTime,
  to24HourTime,
} from '../utils/deskLogic';
import { EmptyState } from './EmptyState';

interface PomodoroAlarmCardProps {
  pomodoro: PomodoroState;
  alarms: AlarmItem[];
  firingAlarm: AlarmItem | null;
  esp32Config: Esp32HardwareConfig;
  onTogglePomodoroOnNova: (origin?: { x: number; y: number }) => void;
  onResetPomodoroOnNova: (origin?: { x: number; y: number }) => void;
  onSwitchPomodoroPhase: (
    phase: PomodoroPhase,
    origin?: { x: number; y: number },
  ) => void;
  onUpdatePomodoroDurations: (
    focusMinutes: number,
    breakMinutes: number,
    origin?: { x: number; y: number },
  ) => void;
  onAddAlarm: (
    time: string,
    label: string,
    tone: AlarmTone,
    rampSeconds: number,
    origin?: { x: number; y: number },
  ) => string | null;
  onToggleAlarm: (id: string, origin?: { x: number; y: number }) => void;
  onDeleteAlarm: (id: string, origin?: { x: number; y: number }) => void;
  onTriggerAlarmOnNova: (id: string, origin?: { x: number; y: number }) => void;
  onDismissAlarmOnNova: (origin?: { x: number; y: number }) => void;
  onSaveSoundConfig: (
    next: Esp32HardwareConfig,
    origin?: { x: number; y: number },
  ) => void;
}

function getButtonOrigin(btn: HTMLElement | null): { x: number; y: number } | undefined {
  if (!btn) return undefined;
  const rect = btn.getBoundingClientRect();
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  };
}

export function PomodoroAlarmCard({
  pomodoro,
  alarms,
  firingAlarm,
  esp32Config,
  onTogglePomodoroOnNova,
  onResetPomodoroOnNova,
  onSwitchPomodoroPhase,
  onUpdatePomodoroDurations,
  onAddAlarm,
  onToggleAlarm,
  onDeleteAlarm,
  onTriggerAlarmOnNova,
  onDismissAlarmOnNova,
  onSaveSoundConfig,
}: PomodoroAlarmCardProps) {
  const [focusInput, setFocusInput] = useState(String(pomodoro.focusMinutes));
  const [breakInput, setBreakInput] = useState(String(pomodoro.breakMinutes));
  const [alarmHour, setAlarmHour] = useState('7');
  const [alarmMinute, setAlarmMinute] = useState('30');
  const [alarmPeriod, setAlarmPeriod] = useState<'AM' | 'PM'>('AM');
  const [newAlarmLabel, setNewAlarmLabel] = useState('');
  const [alarmError, setAlarmError] = useState<string | null>(null);
  const [alarmSavedFeedback, setAlarmSavedFeedback] = useState(false);
  const [timerSavedFeedback, setTimerSavedFeedback] = useState(false);

  const [soundDraft, setSoundDraft] = useState<Esp32HardwareConfig>(esp32Config);
  const [soundSavedFeedback, setSoundSavedFeedback] = useState(false);

  useEffect(() => {
    setFocusInput(String(pomodoro.focusMinutes));
    setBreakInput(String(pomodoro.breakMinutes));
  }, [pomodoro.focusMinutes, pomodoro.breakMinutes]);

  useEffect(() => {
    setSoundDraft(esp32Config);
  }, [esp32Config]);

  useEffect(() => {
    if (!timerSavedFeedback) return;
    const t = window.setTimeout(() => setTimerSavedFeedback(false), 1400);
    return () => window.clearTimeout(t);
  }, [timerSavedFeedback]);

  useEffect(() => {
    if (!alarmSavedFeedback) return;
    const t = window.setTimeout(() => setAlarmSavedFeedback(false), 1600);
    return () => window.clearTimeout(t);
  }, [alarmSavedFeedback]);

  useEffect(() => {
    if (!soundSavedFeedback) return;
    const t = window.setTimeout(() => setSoundSavedFeedback(false), 1600);
    return () => window.clearTimeout(t);
  }, [soundSavedFeedback]);

  const handleApplyLimits = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const parsedFocus = Number(focusInput);
    const parsedBreak = Number(breakInput);
    const nextFocus = clampPomodoroMinutes(
      focusInput.trim() === '' ? pomodoro.focusMinutes : parsedFocus,
      pomodoro.focusMinutes,
      90,
    );
    const nextBreak = clampPomodoroMinutes(
      breakInput.trim() === '' ? pomodoro.breakMinutes : parsedBreak,
      pomodoro.breakMinutes,
      30,
    );
    setFocusInput(String(nextFocus));
    setBreakInput(String(nextBreak));
    const submitBtn = e.currentTarget.querySelector<HTMLElement>(
      'button[type="submit"]',
    );
    onUpdatePomodoroDurations(nextFocus, nextBreak, getButtonOrigin(submitBtn));
    setTimerSavedFeedback(true);
  };

  const handleCreateAlarm = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const normalizedTime = to24HourTime(alarmHour, alarmMinute, alarmPeriod);
    if (!normalizedTime) {
      setAlarmError('Pick a valid alarm time.');
      return;
    }

    const submitBtn = e.currentTarget.querySelector<HTMLElement>(
      'button[type="submit"]',
    );
    const err = onAddAlarm(
      normalizedTime,
      newAlarmLabel,
      esp32Config.defaultTone,
      esp32Config.volumeRampEnabled ? esp32Config.rampSeconds : 0,
      getButtonOrigin(submitBtn),
    );
    if (err) {
      setAlarmError(err);
      return;
    }
    setAlarmError(null);
    setNewAlarmLabel('');
    setAlarmSavedFeedback(true);
  };

  const handleSaveSoundSettings = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const submitBtn = e.currentTarget.querySelector<HTMLElement>(
      'button[type="submit"]',
    );
    onSaveSoundConfig(soundDraft, getButtonOrigin(submitBtn));
    setSoundSavedFeedback(true);
  };

  const activeMinutes =
    pomodoro.phase === 'focus' ? pomodoro.focusMinutes : pomodoro.breakMinutes;

  return (
    <div className="mx-auto grid max-w-[1380px] grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-12 items-start">
      {/* Left: Nova Pomodoro */}
      <section
        aria-labelledby="pomodoro-heading"
        className="liquid-glass animate-card-in flex flex-col rounded-3xl p-5 lg:col-span-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-slate-200/60">
          <div className="flex items-center gap-2">
            <Timer
              className={`h-4 w-4 shrink-0 ${
                pomodoro.isRunning ? 'text-blue-700' : 'text-slate-700'
              }`}
              aria-hidden="true"
            />
            <h2
              id="pomodoro-heading"
              className="text-base font-semibold text-slate-900 tracking-tight"
            >
              Nova Pomodoro
            </h2>
          </div>

          <div
            role="group"
            aria-label="Pomodoro phase"
            className="inline-flex items-center gap-1 rounded-xl bg-slate-900/5 p-1 shrink-0"
          >
            <button
              type="button"
              onClick={(e) =>
                onSwitchPomodoroPhase('focus', getButtonOrigin(e.currentTarget))
              }
              aria-pressed={pomodoro.phase === 'focus'}
              className={`min-h-[34px] rounded-lg px-2.5 text-xs font-medium transition-all active:scale-95 whitespace-nowrap ${
                pomodoro.phase === 'focus'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Focus {pomodoro.focusMinutes}m
            </button>
            <button
              type="button"
              onClick={(e) =>
                onSwitchPomodoroPhase('break', getButtonOrigin(e.currentTarget))
              }
              aria-pressed={pomodoro.phase === 'break'}
              className={`min-h-[34px] rounded-lg px-2.5 text-xs font-medium transition-all active:scale-95 whitespace-nowrap ${
                pomodoro.phase === 'break'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Break {pomodoro.breakMinutes}m
            </button>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-500">
              {pomodoro.isRunning
                ? `Running ${pomodoro.phase} on Nova`
                : `Ready on Nova (${pomodoro.phase})`}
            </p>
            <p
              data-testid="pomodoro-nova-target"
              className="mt-1 font-mono text-3xl font-semibold tracking-tight text-slate-900 tabular-nums"
            >
              {String(activeMinutes).padStart(2, '0')}:00
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={(e: MouseEvent<HTMLButtonElement>) =>
                onTogglePomodoroOnNova(getButtonOrigin(e.currentTarget))
              }
              aria-label={
                pomodoro.isRunning ? 'Pause timer on Nova' : 'Start timer on Nova'
              }
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-2xl bg-slate-900 px-4 text-xs font-semibold text-white transition-transform hover:bg-slate-800 active:scale-95 whitespace-nowrap"
            >
              {pomodoro.isRunning ? (
                <>
                  <Pause className="h-4 w-4" aria-hidden="true" />
                  <span>Pause Nova</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" aria-hidden="true" />
                  <span>Start on Nova</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={(e: MouseEvent<HTMLButtonElement>) =>
                onResetPomodoroOnNova(getButtonOrigin(e.currentTarget))
              }
              aria-label="Reset timer on Nova"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-2xl bg-white/80 text-slate-700 transition-transform hover:bg-white hover:text-slate-900 active:scale-95"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <form
          onSubmit={handleApplyLimits}
          className="liquid-glass-subtle mt-5 rounded-2xl p-4"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="focus-limit-input"
                className="block text-xs font-medium text-slate-700"
              >
                Focus (min)
              </label>
              <input
                id="focus-limit-input"
                type="number"
                min={1}
                max={90}
                value={focusInput}
                onChange={(e) => setFocusInput(e.target.value)}
                className="mt-1.5 min-h-[42px] w-full rounded-xl border border-white/85 bg-white/85 px-3 font-mono text-sm font-medium text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="break-limit-input"
                className="block text-xs font-medium text-slate-700"
              >
                Break (min)
              </label>
              <input
                id="break-limit-input"
                type="number"
                min={1}
                max={30}
                value={breakInput}
                onChange={(e) => setBreakInput(e.target.value)}
                className="mt-1.5 min-h-[42px] w-full rounded-xl border border-white/85 bg-white/85 px-3 font-mono text-sm font-medium text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            className={`mt-3 flex min-h-[42px] w-full items-center justify-center rounded-xl px-4 text-xs font-semibold text-white transition-all active:scale-[0.99] ${
              timerSavedFeedback
                ? 'bg-emerald-700 hover:bg-emerald-800'
                : 'bg-blue-700 hover:bg-blue-800'
            }`}
          >
            {timerSavedFeedback ? 'Sent to Nova' : 'Set Nova Timer'}
          </button>
        </form>
      </section>

      {/* Right: Alarms & Sound Options inside Essentials */}
      <section
        aria-labelledby="alarms-heading"
        className="liquid-glass animate-card-in animate-delay-1 flex flex-col rounded-3xl p-5 lg:col-span-7"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-slate-200/60">
          <div className="flex items-center gap-2">
            <Bell
              className={`h-4 w-4 shrink-0 ${
                firingAlarm ? 'animate-bell-wiggle text-amber-700' : 'text-slate-700'
              }`}
              aria-hidden="true"
            />
            <h2
              id="alarms-heading"
              className="text-base font-semibold text-slate-900 tracking-tight"
            >
              Alarms
            </h2>
          </div>

          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {alarms.filter((a) => a.enabled).length} active
          </span>
        </div>

        {firingAlarm && (
          <div
            role="alert"
            className="mt-4 rounded-2xl border border-amber-300 bg-amber-50/90 p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="font-mono text-base font-bold tracking-wide text-amber-950">
                WAKE UP · {firingAlarm.label}
              </p>
              <span className="text-xs font-medium text-amber-800">
                Running on Nova
              </span>
            </div>
            <button
              type="button"
              onClick={(e) => onDismissAlarmOnNova(getButtonOrigin(e.currentTarget))}
              className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl bg-amber-700 px-4 text-xs font-semibold text-white transition-transform hover:bg-amber-800 active:scale-[0.98]"
            >
              <BellOff className="h-4 w-4" aria-hidden="true" />
              <span>Dismiss on Nova</span>
            </button>
          </div>
        )}

        {/* Set New Alarm */}
        <form onSubmit={handleCreateAlarm} className="mt-4 space-y-2.5" noValidate>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
            <div className="sm:col-span-5">
              <span className="block text-[11px] font-medium text-slate-600">Time</span>
              <div className="mt-1 flex items-center gap-1.5">
                <select
                  id="new-alarm-hour"
                  aria-label="Alarm hour"
                  value={alarmHour}
                  onChange={(e) => {
                    setAlarmHour(e.target.value);
                    if (alarmError) setAlarmError(null);
                  }}
                  className="min-h-[42px] flex-1 rounded-xl border border-white/85 bg-white/85 px-2 font-mono text-sm font-semibold text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
                >
                  {Array.from({ length: 12 }, (_, idx) => {
                    const val = String(idx + 1);
                    return (
                      <option key={val} value={val}>
                        {val}
                      </option>
                    );
                  })}
                </select>
                <span aria-hidden="true" className="font-mono text-sm font-semibold text-slate-500">
                  :
                </span>
                <select
                  id="new-alarm-minute"
                  aria-label="Alarm minute"
                  value={alarmMinute}
                  onChange={(e) => {
                    setAlarmMinute(e.target.value);
                    if (alarmError) setAlarmError(null);
                  }}
                  className="min-h-[42px] flex-1 rounded-xl border border-white/85 bg-white/85 px-2 font-mono text-sm font-semibold text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
                >
                  {Array.from({ length: 60 }, (_, idx) => {
                    const val = String(idx).padStart(2, '0');
                    return (
                      <option key={val} value={val}>
                        {val}
                      </option>
                    );
                  })}
                </select>
                <div
                  role="group"
                  aria-label="Alarm AM or PM"
                  className="inline-flex min-h-[42px] items-center rounded-xl border border-white/85 bg-slate-900/5 p-1 shrink-0"
                >
                  {(['AM', 'PM'] as const).map((period) => {
                    const selected = alarmPeriod === period;
                    return (
                      <button
                        key={period}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          setAlarmPeriod(period);
                          if (alarmError) setAlarmError(null);
                        }}
                        className={`min-h-[32px] rounded-lg px-2 text-xs font-semibold transition-all ${
                          selected
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {period}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="sm:col-span-4">
              <label htmlFor="new-alarm-label" className="block text-[11px] font-medium text-slate-600">
                Label
              </label>
              <input
                id="new-alarm-label"
                type="text"
                value={newAlarmLabel}
                onChange={(e) => setNewAlarmLabel(e.target.value)}
                placeholder="Morning wake"
                maxLength={32}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-white/85 bg-white/85 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div className="flex items-end sm:col-span-3">
              <button
                type="submit"
                className={`inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-semibold text-white transition-all active:scale-95 whitespace-nowrap ${
                  alarmSavedFeedback
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-slate-900 hover:bg-slate-800'
                }`}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{alarmSavedFeedback ? 'Added' : 'Set Alarm'}</span>
              </button>
            </div>
          </div>

          {alarmError && (
            <p role="alert" className="text-xs font-medium text-red-700">
              {alarmError}
            </p>
          )}
        </form>

        {/* Saved Alarms List */}
        {alarms.length === 0 ? (
          <EmptyState
            icon={<Bell className="h-4 w-4" aria-hidden="true" />}
            title="No alarms yet"
            hint="Set a time above. The alarm is stored on your Nova, so it still rings without the server."
          />
        ) : (
          <ul aria-label="Saved alarms" className="mt-4 divide-y divide-slate-200/60">
            {alarms.map((item) => (
              <li
                key={item.id}
                className="flex min-h-[56px] items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <p
                    className={`font-mono text-base font-semibold tabular-nums ${
                      item.enabled ? 'text-slate-900' : 'text-slate-500'
                    }`}
                  >
                    {formatDisplayTime(item.time)}
                  </p>
                  <p className="truncate text-xs text-slate-600">
                    {item.label} · {ALARM_TONE_LABELS[item.tone || 'chime']}
                    {item.rampSeconds > 0
                      ? ` · ${item.rampSeconds}s ramp`
                      : ' · Instant'}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={(e: MouseEvent<HTMLButtonElement>) =>
                      onTriggerAlarmOnNova(item.id, getButtonOrigin(e.currentTarget))
                    }
                    aria-label={`Test alarm ${item.label} on Nova`}
                    className="inline-flex min-h-[36px] items-center rounded-xl bg-white/80 px-2.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-white hover:text-slate-900 whitespace-nowrap"
                  >
                    Test on Nova
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={item.enabled}
                    aria-label={`Toggle alarm ${item.label}`}
                    onClick={(e) =>
                      onToggleAlarm(item.id, getButtonOrigin(e.currentTarget))
                    }
                    className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                      item.enabled ? 'bg-blue-700' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-6 w-6 transform rounded-full bg-white shadow-xs transition-transform duration-200 ${
                        item.enabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={(e) => onDeleteAlarm(item.id, getButtonOrigin(e.currentTarget))}
                    aria-label={`Delete alarm ${item.label}`}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-red-50/80 hover:text-red-700 active:scale-90"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {/* Alarm Sound Defaults inside Alarms */}
        <form
          onSubmit={handleSaveSoundSettings}
          className="mt-5 border-t border-slate-200/60 pt-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Volume2 className="h-4 w-4 shrink-0 text-slate-700" aria-hidden="true" />
              <span className="text-xs font-semibold text-slate-900">
                Alarm Sound
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-slate-600">
                Gradual ramp
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={soundDraft.volumeRampEnabled}
                aria-label="Toggle gradual volume ramp-up"
                onClick={() =>
                  setSoundDraft((prev) => ({
                    ...prev,
                    volumeRampEnabled: !prev.volumeRampEnabled,
                  }))
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-200 ${
                  soundDraft.volumeRampEnabled ? 'bg-blue-700' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform duration-200 ${
                    soundDraft.volumeRampEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-600">Default tone</span>
              <select
                value={soundDraft.defaultTone}
                onChange={(e) =>
                  setSoundDraft((prev) => ({
                    ...prev,
                    defaultTone: e.target.value as AlarmTone,
                  }))
                }
                className="min-h-[38px] rounded-xl border border-white/85 bg-white/85 px-2 text-xs text-slate-900"
              >
                {(Object.keys(ALARM_TONE_LABELS) as AlarmTone[]).map((t) => (
                  <option key={t} value={t}>
                    {ALARM_TONE_LABELS[t]}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-600">Ramp duration</span>
              <select
                disabled={!soundDraft.volumeRampEnabled}
                value={soundDraft.rampSeconds}
                onChange={(e) =>
                  setSoundDraft((prev) => ({
                    ...prev,
                    rampSeconds: Number(e.target.value),
                  }))
                }
                className="min-h-[38px] rounded-xl border border-white/85 bg-white/85 px-2 text-xs text-slate-900 disabled:opacity-50"
              >
                <option value={10}>10 sec</option>
                <option value={20}>20 sec</option>
                <option value={30}>30 sec</option>
                <option value={45}>45 sec</option>
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-600">Max volume</span>
              <select
                value={soundDraft.maxVolumePct}
                onChange={(e) =>
                  setSoundDraft((prev) => ({
                    ...prev,
                    maxVolumePct: Number(e.target.value),
                  }))
                }
                className="min-h-[38px] rounded-xl border border-white/85 bg-white/85 px-2 text-xs text-slate-900"
              >
                <option value={50}>50%</option>
                <option value={75}>75%</option>
                <option value={85}>85%</option>
                <option value={100}>100%</option>
              </select>
            </label>

            <div className="flex items-end">
              <button
                type="submit"
                className={`flex min-h-[38px] w-full items-center justify-center rounded-xl px-3 text-xs font-semibold text-white transition-all active:scale-[0.99] whitespace-nowrap ${
                  soundSavedFeedback
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-blue-700 hover:bg-blue-800'
                }`}
              >
                {soundSavedFeedback ? 'Sound Synced' : 'Save Sound'}
              </button>
            </div>
          </div>
        </form>
      </section>
    </div>
  );
}
