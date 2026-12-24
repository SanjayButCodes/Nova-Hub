import {
  AlarmClock,
  CalendarClock,
  CheckSquare,
  CloudSun,
  ChevronRight,
  Flame,
  Pause,
  Play,
  Plug,
  Plus,
  Timer,
  UploadCloud,
  Wifi,
} from 'lucide-react';
import type {
  AlarmItem,
  BriefingWeather,
  GoogleTaskItem,
  HabitItem,
  HabitProgress,
  NovaDeviceStatus,
  NovaTab,
  PomodoroState,
  ScheduleAnalysis,
} from '../types/hub';
import { formatDisplayTime } from '../utils/deskLogic';
import { describeCountdown, minutesUntilTime } from '../utils/today';
import { AnimatedNumber } from './AnimatedNumber';
import { StatusDot } from './StatusDot';

interface TodayHeroProps {
  now: Date;
  /** Shown above the cards on phones, where there is no page title bar. */
  greeting: string;
  firstName: string;
  dateLabel: string;
  schedule: ScheduleAnalysis;
  nowMinutes: number;
  tasks: GoogleTaskItem[];
  habits: HabitItem[];
  habitProgress: HabitProgress;
  nextAlarm: AlarmItem | null;
  pomodoro: PomodoroState;
  weather: BriefingWeather | null;
  novaStatus: NovaDeviceStatus;
  googleLinked: boolean;
  calendarLoading: boolean;
  tasksLoading: boolean;
  onSelectTab: (tab: NovaTab) => void;
  onToggleFocus: (origin?: { x: number; y: number }) => void;
  onAddTask: () => void;
  onAddAlarm: () => void;
  onUpload: (origin?: { x: number; y: number }) => void;
  /** Opens Settings at the Nova connection section. */
  onConnectNova: () => void;
}

const TILE =
  'flex min-h-[96px] flex-col items-start rounded-2xl bg-white/55 p-3.5 text-left transition-colors hover:bg-white/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';
const LABEL = 'flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600';
const ACTION =
  'inline-flex min-h-[48px] items-center justify-center gap-2 rounded-2xl px-3 text-sm font-semibold transition-all active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';

function centerOf(el: HTMLElement) {
  const rect = el.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

export function TodayHero({
  greeting,
  firstName,
  dateLabel,
  schedule,
  nowMinutes,
  tasks,
  habits,
  habitProgress,
  nextAlarm,
  now,
  pomodoro,
  weather,
  novaStatus,
  googleLinked,
  calendarLoading,
  tasksLoading,
  onSelectTab,
  onToggleFocus,
  onAddTask,
  onAddAlarm,
  onUpload,
  onConnectNova,
}: TodayHeroProps) {
  const current = schedule.currentEvent;
  const next = schedule.nextUpEvent;
  const openTasks = tasks.filter((t) => t.status === 'needsAction');
  const bestStreak = habits.reduce((best, h) => Math.max(best, h.streak), 0);
  const alarmMinutes = nextAlarm ? minutesUntilTime(nextAlarm.time, now) : null;

  let nextUpTitle: string;
  let nextUpDetail: string;
  if (current) {
    nextUpTitle = current.title;
    nextUpDetail = `Now, until ${formatDisplayTime(current.endTime)}`;
  } else if (next) {
    nextUpTitle = next.title;
    nextUpDetail = `${formatDisplayTime(next.startTime)}, ${describeCountdown(next.startMinutes - nowMinutes)}`;
  } else if (!googleLinked) {
    nextUpTitle = 'Connect Google to see your day';
    nextUpDetail = 'Calendar and Tasks need permission';
  } else {
    nextUpTitle = schedule.completedCount > 0 ? 'All done for today' : 'Nothing on your calendar';
    nextUpDetail = schedule.completedCount > 0 ? `${schedule.completedCount} events finished` : 'A free day';
  }

  const novaText = novaStatus.isOnline
    ? 'Nova online'
    : novaStatus.bluetoothMode
      ? 'Nova in Bluetooth'
      : novaStatus.hotspotMode
        ? 'Nova hotspot on'
        : novaStatus.lastSeenAt
          ? 'Nova offline'
          : 'Nova not set up';

  const focusLabel = pomodoro.isRunning
    ? `${pomodoro.phase === 'focus' ? 'Focus' : 'Break'} running on Nova`
    : `${pomodoro.focusMinutes}m focus, ${pomodoro.breakMinutes}m break`;

  return (
    <section aria-label="Today at a glance" className="liquid-glass animate-card-in flex flex-col gap-4 rounded-3xl p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 md:justify-end">
        <div className="min-w-0 md:hidden">
          <h1 className="truncate text-xl font-bold tracking-tight text-slate-900">
            {greeting}
            {firstName ? `, ${firstName}` : ''}
          </h1>
          <p className="mt-0.5 text-xs text-slate-600">{dateLabel}</p>
        </div>
        <ul aria-label="Status" className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-700">
          {weather && (
            <li className="inline-flex min-h-[28px] items-center gap-1.5 rounded-full bg-white/60 px-2.5 tabular-nums">
              <CloudSun className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
              {weather.tempC}°C {weather.condition}
            </li>
          )}
          <li className="inline-flex min-h-[28px] items-center gap-1.5 rounded-full bg-white/60 px-2.5">
            <Wifi className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
            <StatusDot online={novaStatus.isOnline} />
            {novaText}
          </li>
        </ul>
      </div>

      {!novaStatus.lastSeenAt && (
        <button
          type="button"
          onClick={onConnectNova}
          className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded-2xl bg-blue-50/80 px-4 py-3 text-left transition-colors hover:bg-blue-100/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <Plug className="h-4 w-4 shrink-0 text-blue-800" aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-blue-900">Connect your Nova</span>
              <span className="block text-xs text-blue-900">Get the server address and token in Settings</span>
            </span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-blue-800" aria-hidden="true" />
        </button>
      )}

      <button
        type="button"
        onClick={() => onSelectTab('schedule')}
        className="flex w-full flex-col items-start rounded-2xl bg-white/60 p-4 text-left transition-colors hover:bg-white/85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
      >
        <span className={LABEL}>
          <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
          {current ? 'Happening now' : 'Next up'}
        </span>
        <span className="mt-1.5 max-w-full text-xl font-semibold leading-tight tracking-tight text-slate-900 md:text-2xl">
          {calendarLoading ? <span className="skeleton block h-7 w-48 rounded-md" /> : nextUpTitle}
        </span>
        <span className="mt-1 text-sm text-slate-600 tabular-nums">{calendarLoading ? '\u00a0' : nextUpDetail}</span>
      </button>

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <button type="button" onClick={() => onSelectTab('essentials')} className={TILE}>
          <span className={LABEL}>
            <AlarmClock className="h-3.5 w-3.5" aria-hidden="true" />
            Next alarm
          </span>
          <span className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {nextAlarm ? formatDisplayTime(nextAlarm.time) : 'None'}
          </span>
          <span className="mt-0.5 max-w-full truncate text-xs text-slate-600">
            {nextAlarm && alarmMinutes !== null
              ? `${nextAlarm.label}, ${describeCountdown(alarmMinutes)}`
              : 'Tap to add one'}
          </span>
        </button>

        <button type="button" onClick={() => onSelectTab('tasks')} className={TILE}>
          <span className={LABEL}>
            <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
            Open tasks
          </span>
          <span className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {tasksLoading ? <span className="skeleton inline-block h-7 w-10 rounded-md align-middle" /> : <AnimatedNumber value={openTasks.length} />}
          </span>
          <span className="mt-0.5 max-w-full truncate text-xs text-slate-600">
            {tasksLoading ? '\u00a0' : openTasks[0] ? openTasks[0].title : googleLinked ? 'Inbox zero' : 'Google not connected'}
          </span>
        </button>

        <button type="button" onClick={() => onSelectTab('tasks')} className={TILE}>
          <span className={LABEL}>
            <Flame className="h-3.5 w-3.5" aria-hidden="true" />
            Habits
          </span>
          <span className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            <AnimatedNumber value={habitProgress.completed} />/{habitProgress.total}
          </span>
          <span className="mt-0.5 text-xs text-slate-600 tabular-nums">
            {habitProgress.total === 0
              ? 'Add your first habit'
              : bestStreak > 0
                ? `Best streak ${bestStreak} ${bestStreak === 1 ? 'day' : 'days'}`
                : `${habitProgress.percentage}% done today`}
          </span>
        </button>

        <button type="button" onClick={() => onSelectTab('essentials')} className={TILE}>
          <span className={LABEL}>
            <Timer className="h-3.5 w-3.5" aria-hidden="true" />
            Focus timer
          </span>
          <span className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {pomodoro.isRunning ? 'Running' : `${pomodoro.focusMinutes}m`}
          </span>
          <span className="mt-0.5 max-w-full truncate text-xs text-slate-600">{focusLabel}</span>
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4" role="group" aria-label="Quick actions">
        <button
          type="button"
          onClick={(e) => onToggleFocus(centerOf(e.currentTarget))}
          className={`${ACTION} bg-slate-900 text-white hover:bg-slate-800`}
        >
          {pomodoro.isRunning ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
          {pomodoro.isRunning ? 'Pause focus' : 'Start focus'}
        </button>
        <button type="button" onClick={onAddTask} className={`${ACTION} bg-white/80 text-slate-900 hover:bg-white`}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add task
        </button>
        <button type="button" onClick={onAddAlarm} className={`${ACTION} bg-white/80 text-slate-900 hover:bg-white`}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add alarm
        </button>
        <button
          type="button"
          onClick={(e) => onUpload(centerOf(e.currentTarget))}
          className={`${ACTION} bg-white/80 text-slate-900 hover:bg-white`}
        >
          <UploadCloud className="h-4 w-4" aria-hidden="true" />
          Upload to Nova
        </button>
      </div>
    </section>
  );
}
