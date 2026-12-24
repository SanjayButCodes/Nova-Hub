import type { CalendarEvent } from '../types/hub';
import type { RawGoogleCalendarEvent } from '../types/google';

export interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The date and time on a wall clock in `timeZone` (browser time zone when omitted). */
export function wallClock(date: Date, timeZone?: string): WallClock {
  if (!timeZone) {
    return {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hour: date.getHours(),
      minute: date.getMinutes(),
    };
  }

  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }

  const parts = formatter.formatToParts(date);
  const read = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: read('hour') % 24,
    minute: read('minute'),
  };
}

function toHHMM(w: WallClock): string {
  return `${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}`;
}

export function toDateKey(w: WallClock): string {
  return `${w.year}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`;
}

function shortDateLabel(date: Date, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone,
  }).format(date);
}

export function mapGoogleCalendarEvents(
  items: RawGoogleCalendarEvent[],
  timeZone?: string,
): CalendarEvent[] {
  return items
    .filter((item) => item.status !== 'cancelled')
    .map((item) => {
      const title = item.summary?.trim() || '(Untitled event)';
      const isAllDay = Boolean(item.start?.date && !item.start?.dateTime);

      let startTime = '00:00';
      let endTime = '23:59';
      let dateKey: string | undefined;
      let dateLabel: string | undefined;

      if (isAllDay && item.start?.date) {
        dateKey = item.start.date;
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(item.start.date);
        if (match) {
          // All-day dates have no time zone, so format them as plain UTC dates.
          const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
          if (!Number.isNaN(d.getTime())) {
            dateLabel = shortDateLabel(d, 'UTC');
          }
        }
      } else if (!isAllDay && item.start?.dateTime && item.end?.dateTime) {
        const startDate = new Date(item.start.dateTime);
        const endDate = new Date(item.end.dateTime);
        if (!Number.isNaN(startDate.getTime()) && !Number.isNaN(endDate.getTime())) {
          const startClock = wallClock(startDate, timeZone);
          startTime = toHHMM(startClock);
          endTime = toHHMM(wallClock(endDate, timeZone));
          dateKey = toDateKey(startClock);
          dateLabel = shortDateLabel(startDate, timeZone);
        }
      }

      const lower = title.toLowerCase();
      const category: CalendarEvent['category'] =
        lower.includes('focus') || lower.includes('deep work') || lower.includes('block')
          ? 'focus'
          : lower.includes('lunch') || lower.includes('break') || lower.includes('gym')
            ? 'personal'
            : 'meeting';

      return {
        id: item.id,
        title,
        startTime,
        endTime,
        dateKey,
        dateLabel,
        location: item.location?.trim() || undefined,
        category,
        isAllDay,
        htmlLink: item.htmlLink,
      };
    });
}
