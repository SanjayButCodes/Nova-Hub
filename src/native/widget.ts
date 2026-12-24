import { Capacitor, registerPlugin } from '@capacitor/core';
import type { AlarmItem, CalendarEvent } from '../types/hub';
import { eventStartDate, parseClock } from './schedule';

export interface WidgetData {
  alarmLabel: string | null;
  alarmTime: string | null;
  eventTitle: string | null;
  eventTime: string | null;
  updatedAt: number;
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

let lastPushedKey: string | null = null;

/** Same key means the widget already shows this. The minute is included so a passed event or alarm gets replaced. */
export function widgetCacheKey(data: WidgetData): string {
  const minute = Math.floor(data.updatedAt / 60_000);
  return JSON.stringify([data.alarmLabel, data.alarmTime, data.eventTitle, data.eventTime, minute]);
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
