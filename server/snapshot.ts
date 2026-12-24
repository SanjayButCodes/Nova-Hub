import type { BriefingData, BriefingWeather, DeviceSnapshot, GoogleTaskItem, HubState } from '../src/types/hub';
import type { RawGoogleCalendarEvent, RawGoogleTask } from '../src/types/google';
import { mapGoogleCalendarEvents, toDateKey, wallClock } from '../src/utils/calendarMapping';
import { analyzeSchedule, buildNaturalVoiceScript, calculateHabitProgress, rolloverHabits } from '../src/utils/deskLogic';
import type { StoredBriefing } from './store';
import { toAscii, truncateAscii } from './util';

const MAX_EVENTS = 8;

/** Milliseconds between UTC and the wall clock of `timeZone` at the given moment. */
function zoneOffsetMs(date: Date, timeZone: string): number {
  const w = wallClock(date, timeZone);
  const wallAsUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  return wallAsUtc - Math.floor(date.getTime() / 60000) * 60000;
}

/** Start and end of "today" in the user's time zone. */
export function dayBounds(now: Date, timeZone: string): { start: Date; end: Date; dateKey: string } {
  const w = wallClock(now, timeZone);
  const startOfDay = (dayOffset: number): Date => {
    const guess = Date.UTC(w.year, w.month - 1, w.day + dayOffset, 0, 0);
    // Two passes so days with a clock change still land on midnight.
    const first = guess - zoneOffsetMs(new Date(guess), timeZone);
    return new Date(guess - zoneOffsetMs(new Date(first), timeZone));
  };
  return { start: startOfDay(0), end: startOfDay(1), dateKey: toDateKey(w) };
}

function briefingIsFromToday(briefing: StoredBriefing | null, todayKey: string, timeZone: string): boolean {
  if (!briefing) return false;
  const written = new Date(briefing.updatedAt);
  return !Number.isNaN(written.getTime()) && toDateKey(wallClock(written, timeZone)) === todayKey;
}

export interface SnapshotInput {
  now: Date;
  state: HubState;
  googleLinked: boolean;
  events: RawGoogleCalendarEvent[];
  tasks: RawGoogleTask[];
  weather: BriefingWeather | null;
  briefing: StoredBriefing | null;
}

export function buildSnapshot(input: SnapshotInput): DeviceSnapshot {
  const { now, state, googleLinked, events, tasks, weather } = input;
  const timezone = state.timezone;
  const clock = wallClock(now, timezone);
  const nowMinutes = clock.hour * 60 + clock.minute;
  // Yesterday's AI text would repeat old weather and meetings, so only today's counts.
  const briefing = briefingIsFromToday(input.briefing, toDateKey(clock), timezone) ? input.briefing : null;

  const schedule = analyzeSchedule(mapGoogleCalendarEvents(events, timezone), nowMinutes);
  const upcoming = schedule.events.filter((e) => e.status !== 'past').slice(0, MAX_EVENTS);

  const openTasks = tasks.filter((t) => t.status !== 'completed' && t.title?.trim());
  // Yesterday's ticks no longer count, even if no browser has been open since.
  const habits = rolloverHabits(state.habits, toDateKey(clock));
  const progress = calculateHabitProgress(habits);

  const taskItems: GoogleTaskItem[] = tasks.map((t) => ({
    id: t.id,
    title: t.title ?? '',
    status: t.status === 'completed' ? 'completed' : 'needsAction',
    taskListId: '',
  }));

  const briefingData: BriefingData = {
    id: 'device-briefing',
    weather,
    summaryLine: briefing?.summaryLine,
    highlights: briefing?.highlights ?? [],
    tips: briefing?.tips ?? [],
    voiceScript: briefing?.voiceScript,
    source: briefing ? 'ai' : weather ? 'weather-only' : 'loading',
    updatedAt: briefing?.updatedAt ?? now.toISOString(),
  };

  // buildNaturalVoiceScript reads the clock with getHours(), so hand it the user's wall clock.
  const wallClockDate = new Date(clock.year, clock.month - 1, clock.day, clock.hour, clock.minute);

  return {
    dateKey: toDateKey(clock),
    timezone,
    utcOffsetMinutes: Math.round(zoneOffsetMs(now, timezone) / 60000),
    googleLinked,
    events: upcoming.map((e) => ({
      start: e.startTime,
      end: e.endTime,
      title: truncateAscii(e.title, 40) || '(event)',
      allDay: Boolean(e.isAllDay),
    })),
    tasks: {
      open: openTasks.length,
      top: openTasks.slice(0, 3).map((t) => truncateAscii(t.title ?? '', 40)),
    },
    habits: {
      done: progress.completed,
      total: progress.total,
      todo: habits
        .filter((h) => !h.completedToday)
        .slice(0, 3)
        .map((h) => truncateAscii(h.title, 32)),
    },
    weather: weather
      ? {
          tempC: weather.tempC,
          feelsLikeC: weather.feelsLikeC ?? null,
          condition: truncateAscii(weather.condition, 24),
          highC: weather.highC,
          lowC: weather.lowC,
          rainPct: weather.precipChancePct ?? null,
          windKmh: weather.windKmh,
          location: truncateAscii(weather.location, 24),
        }
      : null,
    briefing: toAscii(
      buildNaturalVoiceScript({
        now: wallClockDate,
        schedule,
        habits,
        tasks: taskItems,
        briefing: briefingData,
      }),
    ),
    alarms: state.alarms.map((a) => ({
      id: a.id,
      time: a.time,
      label: truncateAscii(a.label, 32),
      enabled: a.enabled,
      tone: a.tone,
      rampSeconds: a.rampSeconds,
    })),
    pomodoro: {
      focusMinutes: state.pomodoro.focusMinutes,
      breakMinutes: state.pomodoro.breakMinutes,
    },
    config: state.esp32Config,
  };
}
