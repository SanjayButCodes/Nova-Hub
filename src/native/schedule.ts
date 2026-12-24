import type { AlarmItem, CalendarEvent } from '../types/hub';

export const ALARM_CHANNEL_ID = 'nova-alarms';
// Android channel settings cannot change after creation, so the private-visibility reminder channel has a new id.
export const REMINDER_CHANNEL_ID = 'nova-reminders-v2';
export const LEGACY_REMINDER_CHANNEL_ID = 'nova-reminders';

/** Ids 1..999999 are alarms, 1_000_000..1_999_999 events, 2_000_000+ one-off notifications. */
export const ALARM_ID_BASE = 1;
export const EVENT_ID_BASE = 1_000_000;
export const IMMEDIATE_ID_BASE = 2_000_000;

export const DEFAULT_LEAD_MINUTES = 5;
export const EVENT_HORIZON_MS = 48 * 60 * 60 * 1000;
/** A reminder must fire at least this long after planning, or the phone may drop or show it late. */
export const MIN_FIRE_LEAD_MS = 5_000;
/** Android keeps at most 500 alarms per app; stay below that. */
export const MAX_PLANNED = 400;

/** 32-bit FNV-1a, so the same id always maps to the same notification id. */
export function stableHash(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function alarmNotificationId(alarmId: string): number {
  return ALARM_ID_BASE + (stableHash(`alarm:${alarmId}`) % 999_999);
}

export function eventNotificationId(eventKey: string): number {
  return EVENT_ID_BASE + (stableHash(`event:${eventKey}`) % 1_000_000);
}

export function immediateNotificationId(tag: string): number {
  return IMMEDIATE_ID_BASE + (stableHash(`now:${tag}`) % 1_000_000);
}

/** True for ids that syncNativeSchedule owns (alarms and event reminders). */
export function isScheduledId(id: number): boolean {
  return id >= ALARM_ID_BASE && id < IMMEDIATE_ID_BASE;
}

export interface PlannedNotification {
  id: number;
  kind: 'alarm' | 'event';
  /** The alarm id or calendar event id this came from. */
  sourceId: string;
  title: string;
  body: string;
  channelId: string;
  /** Daily repeat at this local time (alarms). */
  daily?: { hour: number; minute: number };
  /** One-shot time (event reminders). */
  at?: Date;
}

export interface PlanInput {
  alarms: readonly AlarmItem[];
  events: readonly CalendarEvent[];
  remindersEnabled: boolean;
  leadMinutes?: number;
  now: Date;
}

export function parseClock(value: string | undefined): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec((value ?? '').trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

function parseDateKey(key: string | undefined): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key ?? '');
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/** Local start time of a timed event; events without a date are taken to be today. */
export function eventStartDate(event: CalendarEvent, now: Date): Date | null {
  if (event.isAllDay) return null;
  const clock = parseClock(event.startTime);
  if (!clock) return null;
  const date = parseDateKey(event.dateKey) ?? {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  };
  const start = new Date(date.year, date.month - 1, date.day, clock.hour, clock.minute, 0, 0);
  return Number.isNaN(start.getTime()) ? null : start;
}

export function normalizeLeadMinutes(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_LEAD_MINUTES;
  return Math.min(1440, Math.max(0, Math.round(value)));
}

function formatClock(clock: { hour: number; minute: number }): string {
  const hour12 = clock.hour % 12 === 0 ? 12 : clock.hour % 12;
  return `${hour12}:${String(clock.minute).padStart(2, '0')} ${clock.hour < 12 ? 'AM' : 'PM'}`;
}

/** Takes the next free id so two sources that hash alike do not overwrite each other. */
function claimId(wanted: number, used: Set<number>, base: number, span: number): number {
  let id = wanted;
  while (used.has(id)) id = base + ((id - base + 1) % span);
  used.add(id);
  return id;
}

/** What should be scheduled on the phone right now. Pure: no plugin calls, no clock reads. */
export function planNotifications(input: PlanInput): PlannedNotification[] {
  const { alarms, events, remindersEnabled, now } = input;
  const lead = normalizeLeadMinutes(input.leadMinutes);
  const used = new Set<number>();
  const planned: PlannedNotification[] = [];

  for (const alarm of alarms) {
    if (!alarm.enabled) continue;
    const clock = parseClock(alarm.time);
    if (!clock) continue;
    planned.push({
      id: claimId(alarmNotificationId(alarm.id), used, ALARM_ID_BASE, 999_999),
      kind: 'alarm',
      sourceId: alarm.id,
      title: alarm.label.trim() || 'Alarm',
      body: 'Nova Hub alarm',
      channelId: ALARM_CHANNEL_ID,
      daily: clock,
    });
  }

  if (remindersEnabled) {
    const horizon = now.getTime() + EVENT_HORIZON_MS;
    const seen = new Set<string>();
    const upcoming: { event: CalendarEvent; start: Date; key: string }[] = [];

    for (const event of events) {
      const start = eventStartDate(event, now);
      if (!start) continue;
      const fireAt = start.getTime() - lead * 60_000;
      if (fireAt <= now.getTime() + MIN_FIRE_LEAD_MS || start.getTime() > horizon) continue;
      const key = `${event.id}|${event.dateKey ?? ''}|${event.startTime}`;
      if (seen.has(key)) continue;
      seen.add(key);
      upcoming.push({ event, start, key });
    }

    upcoming.sort((a, b) => a.start.getTime() - b.start.getTime() || a.key.localeCompare(b.key));

    for (const { event, start, key } of upcoming) {
      const clock = parseClock(event.startTime);
      planned.push({
        id: claimId(eventNotificationId(key), used, EVENT_ID_BASE, 1_000_000),
        kind: 'event',
        sourceId: event.id,
        title: `Upcoming: ${event.title.trim() || 'Event'}`,
        body: clock ? `Starts at ${formatClock(clock)}` : 'Starting soon',
        channelId: REMINDER_CHANNEL_ID,
        at: new Date(start.getTime() - lead * 60_000),
      });
    }
  }

  // Alarms come first in the list, so the cap drops the latest events before any alarm.
  return planned.slice(0, MAX_PLANNED);
}
