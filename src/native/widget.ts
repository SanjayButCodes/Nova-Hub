import { Capacitor, registerPlugin } from '@capacitor/core';
import type { AlarmItem, CalendarEvent, GoogleTaskItem, HabitItem, NovaDeviceStatus, PomodoroState } from '../types/hub';
import { eventStartDate, parseClock } from './schedule';

export interface FocusWidgetData {
  phase: 'focus' | 'break';
  running: boolean;
  /** Epoch ms the running phase ends; null when paused, idle or already over. */
  endsAt: number | null;
  remainingSeconds: number;
}

export interface TasksWidgetData {
  open: number;
  items: string[];
}

export interface HabitsWidgetData {
  done: number;
  total: number;
  items: string[];
}

export interface NovaStatusWidgetData {
  online: boolean;
  wifi: string | null;
  lastSeenAt: number | null;
}

export interface WidgetData {
  alarmLabel: string | null;
  alarmTime: string | null;
  eventTitle: string | null;
  eventTime: string | null;
  updatedAt: number;
  /** The groups below are optional: a payload without one leaves that widget's data as it was. */
  focus?: FocusWidgetData;
  tasks?: TasksWidgetData;
  habits?: HabitsWidgetData;
  nova?: NovaStatusWidgetData;
}

export interface NovaWidgetPlugin {
  update(data: WidgetData): Promise<void>;
}

const NovaWidget = registerPlugin<NovaWidgetPlugin>('NovaWidget');

const pad = (n: number) => String(n).padStart(2, '0');

/** What the home-screen widget shows: the next alarm within 24 h and the next timed event today. */
export function buildWidgetData(
  alarms: readonly AlarmItem[],
  events: readonly CalendarEvent[],
  now: Date,
): WidgetData {
  let alarmLabel: string | null = null;
  let alarmTime: string | null = null;
  let alarmAt = Infinity;

  for (const alarm of alarms) {
    if (!alarm.enabled) continue;
    const clock = parseClock(alarm.time);
    if (!clock) continue;
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), clock.hour, clock.minute, 0, 0);
    if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
    const at = next.getTime();
    if (at - now.getTime() > 24 * 60 * 60 * 1000 || at >= alarmAt) continue;
    alarmAt = at;
    alarmLabel = alarm.label.trim() || 'Alarm';
    alarmTime = `${pad(clock.hour)}:${pad(clock.minute)}`;
  }

  let eventTitle: string | null = null;
  let eventTime: string | null = null;
  let eventAt = Infinity;
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();

  for (const event of events) {
    const start = eventStartDate(event, now);
    if (!start) continue;
    const at = start.getTime();
    if (at <= now.getTime() || at >= endOfToday || at >= eventAt) continue;
    const clock = parseClock(event.startTime);
    if (!clock) continue;
    eventAt = at;
    eventTitle = event.title.trim() || 'Event';
    eventTime = `${pad(clock.hour)}:${pad(clock.minute)}`;
  }

  return { alarmLabel, alarmTime, eventTitle, eventTime, updatedAt: now.getTime() };
}

const MAX_LIST_ITEMS = 3;

const shortText = (text: string) => text.trim().slice(0, 60);

// The app only stores the seconds left when the timer started, so the end time is anchored to when we first saw it.
let focusAnchor: { key: string; startedAt: number } | null = null;

export function resetFocusAnchor(): void {
  focusAnchor = null;
}

export function buildFocusWidget(
  pomodoro: Pick<PomodoroState, 'phase' | 'isRunning' | 'secondsRemaining'>,
  nowMs: number,
): FocusWidgetData {
  const remaining = Math.max(0, Math.round(pomodoro.secondsRemaining));
  if (!pomodoro.isRunning || remaining === 0) {
    focusAnchor = null;
    return { phase: pomodoro.phase, running: false, endsAt: null, remainingSeconds: remaining };
  }
  const key = `${pomodoro.phase}:${remaining}`;
  if (!focusAnchor || focusAnchor.key !== key) focusAnchor = { key, startedAt: nowMs };
  const endsAt = focusAnchor.startedAt + remaining * 1000;
  if (endsAt <= nowMs) return { phase: pomodoro.phase, running: false, endsAt: null, remainingSeconds: 0 };
  return { phase: pomodoro.phase, running: true, endsAt, remainingSeconds: Math.ceil((endsAt - nowMs) / 1000) };
}

/** Open count and the next titles; tasks with a due date come first, soonest first. */
export function buildTasksWidget(tasks: readonly GoogleTaskItem[]): TasksWidgetData {
  const open = tasks.filter((t) => t.status === 'needsAction');
  const dueOf = (t: GoogleTaskItem) => {
    const due = t.due ? Date.parse(t.due) : Infinity;
    return Number.isNaN(due) ? Infinity : due;
  };
  const items = open
    .map((t, index) => ({ t, index, due: dueOf(t) }))
    .sort((a, b) => a.due - b.due || a.index - b.index)
    .map(({ t }) => shortText(t.title))
    .filter(Boolean)
    .slice(0, MAX_LIST_ITEMS);
  return { open: open.length, items };
}

/** Done/total for today plus up to three names, habits still to do first. */
export function buildHabitsWidget(habits: readonly HabitItem[]): HabitsWidgetData {
  const todo = habits.filter((h) => !h.completedToday);
  const items = [...todo, ...habits.filter((h) => h.completedToday)]
    .map((h) => shortText(h.title))
    .filter(Boolean)
    .slice(0, MAX_LIST_ITEMS);
  return { done: habits.length - todo.length, total: habits.length, items };
}

type NovaStatusSource = Pick<NovaDeviceStatus, 'isOnline' | 'wifiConnected' | 'connectedWifi' | 'lastSeenAt'>;

export function buildNovaStatusWidget(status: NovaStatusSource): NovaStatusWidgetData {
  const seen = status.lastSeenAt ? Date.parse(status.lastSeenAt) : NaN;
  const wifi = status.wifiConnected ? status.connectedWifi?.trim() || null : null;
  return { online: status.isOnline, wifi, lastSeenAt: Number.isNaN(seen) ? null : seen };
}

export interface WidgetSources {
  alarms: readonly AlarmItem[];
  events: readonly CalendarEvent[];
  pomodoro: Pick<PomodoroState, 'phase' | 'isRunning' | 'secondsRemaining'>;
  tasks: readonly GoogleTaskItem[];
  habits: readonly HabitItem[];
  novaStatus: NovaStatusSource;
}

/** The full payload for all five widgets. */
export function buildWidgetPayload(src: WidgetSources, now: Date): WidgetData {
  return {
    ...buildWidgetData(src.alarms, src.events, now),
    focus: buildFocusWidget(src.pomodoro, now.getTime()),
    tasks: buildTasksWidget(src.tasks),
    habits: buildHabitsWidget(src.habits),
    nova: buildNovaStatusWidget(src.novaStatus),
  };
}

let lastPushedKey: string | null = null;

/** Same key means the widget already shows this. The minute is included so a passed event or alarm gets replaced. */
export function widgetCacheKey(data: WidgetData): string {
  const minute = Math.floor(data.updatedAt / 60_000);
  return JSON.stringify([
    data.alarmLabel,
    data.alarmTime,
    data.eventTitle,
    data.eventTime,
    data.focus ?? null,
    data.tasks ?? null,
    data.habits ?? null,
    data.nova ?? null,
    minute,
  ]);
}

/** Sends the data to the native widget. Never throws: the plugin may not be installed. */
export async function pushWidgetData(data: WidgetData): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const key = widgetCacheKey(data);
  if (key === lastPushedKey) return;
  try {
    await NovaWidget.update(data);
    lastPushedKey = key;
  } catch {
    // No widget plugin in this build.
  }
}
