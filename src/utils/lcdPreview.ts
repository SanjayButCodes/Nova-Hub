// Turns the data the web app already has into what the Nova's firmware keeps after a sync (an `LcdSnapshot`) and
// into the live fields of its display view, so the Nova screen preview runs the same Ui and Animator as the device.
// The text and animations themselves live in lcdCore.ts, lcdUi.ts and lcdAnim.ts (ports of the firmware).

import type {
  AlarmItem,
  BriefingData,
  BriefingWeather,
  GoogleTaskItem,
  HabitItem,
  PomodoroState,
  ScheduleAnalysis,
} from '../types/hub';
import {
  buildNaturalVoiceScript,
  calculateHabitProgress,
  getPhaseDurationSeconds,
  parseTimeToMinutes,
} from './deskLogic';
import type { LcdClock, LcdSnapshot } from './lcdCore';
import { defaultView, type UiView } from './lcdUi';

export interface LcdPreviewInput {
  now: Date;
  schedule: ScheduleAnalysis;
  tasks: GoogleTaskItem[];
  habits: HabitItem[];
  weather: BriefingWeather | null;
  alarms: AlarmItem[];
  pomodoro: PomodoroState;
  googleLinked: boolean;
  /** Label of the alarm that is ringing, or null. */
  ringingLabel: string | null;
  /** The Nova was seen before but the server has not heard from it lately. */
  deviceOffline: boolean;
  wifiSsid: string | null;
  wifiConnected: boolean;
  serverOk: boolean;
  lastSeenAt: string | null;
  /** The text of the morning briefing the Nova would read; built from the other data when missing. */
  briefing?: string | null;
  /** The Nova's address on the Wi-Fi, for the Status page; "CONNECTED" is shown when the app does not know it. */
  wifiIp?: string | null;
  /** Wi-Fi signal in dBm, for the signal bars; the app does not receive it today, so a good signal is assumed. */
  wifiRssi?: number | null;
}

/** The firmware's lround, with the clamps nova_json.cpp applies to weather numbers. */
function whole(value: number, min: number, max: number): number {
  const rounded = Math.sign(value) * Math.round(Math.abs(value));
  return Math.max(min, Math.min(max, rounded));
}

const MAX_EVENTS = 8;
const ASSUMED_RSSI = -55;

/** What the server's sync answer holds for the Nova (see buildSnapshot in server/snapshot.ts). */
export function buildLcdSnapshot(input: LcdPreviewInput): LcdSnapshot {
  const { schedule, tasks, habits, weather, alarms } = input;
  const progress = calculateHabitProgress(habits);
  const open = tasks.filter((t) => t.status === 'needsAction' && t.title.trim() !== '');

  const briefingData: BriefingData = {
    id: 'lcd-preview',
    weather,
    highlights: [],
    tips: [],
    source: weather ? 'weather-only' : 'loading',
    updatedAt: input.now.toISOString(),
  };
  const briefing =
    input.briefing ?? buildNaturalVoiceScript({ now: input.now, schedule, habits, tasks, briefing: briefingData });

  return {
    googleLinked: input.googleLinked,
    events: schedule.events
      .filter((e) => e.status !== 'past')
      .slice(0, MAX_EVENTS)
      .map((e) => ({
        startMin: parseTimeToMinutes(e.startTime),
        endMin: parseTimeToMinutes(e.endTime),
        title: e.title.slice(0, 40) || '(event)',
        allDay: Boolean(e.isAllDay),
      })),
    tasksOpen: open.length,
    topTasks: open.slice(0, 3).map((t) => t.title.slice(0, 40)),
    habitsDone: progress.completed,
    habitsTotal: progress.total,
    habitsTodo: habits
      .filter((h) => !h.completedToday)
      .slice(0, 3)
      .map((h) => h.title.slice(0, 32)),
    weather: weather
      ? {
          valid: true,
          tempC: whole(weather.tempC, -99, 99),
          highC: whole(weather.highC, -99, 99),
          lowC: whole(weather.lowC, -99, 99),
          windKmh: whole(weather.windKmh, 0, 999),
          hasFeelsLike: typeof weather.feelsLikeC === 'number',
          feelsLikeC: whole(weather.feelsLikeC ?? 0, -99, 99),
          hasRain: typeof weather.precipChancePct === 'number',
          rainPct: whole(weather.precipChancePct ?? 0, 0, 100),
          condition: weather.condition.slice(0, 24),
          location: weather.location.slice(0, 24),
        }
      : {
          valid: false,
          tempC: 0,
          highC: 0,
          lowC: 0,
          windKmh: 0,
          hasFeelsLike: false,
          feelsLikeC: 0,
          hasRain: false,
          rainPct: 0,
          condition: '',
          location: '',
        },
    briefing,
    alarms: alarms.map((a) => {
      const minutes = parseTimeToMinutes(a.time);
      return { label: a.label.slice(0, 32), hour: Math.floor(minutes / 60), minute: minutes % 60, enabled: a.enabled };
    }),
  };
}

export function clockOf(date: Date): LcdClock {
  return {
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
    hour: date.getHours(),
    minute: date.getMinutes(),
    second: date.getSeconds(),
  };
}

/** The live fields of the display view in normal mode (the engine adds the mode and keeps the clock running). */
export function buildLcdView(input: LcdPreviewInput, snapshot: LcdSnapshot): UiView {
  const total = getPhaseDurationSeconds(input.pomodoro);
  let secondsSinceSync = -1;
  if (input.lastSeenAt) {
    const seen = new Date(input.lastSeenAt).getTime();
    if (Number.isFinite(seen)) secondsSinceSync = Math.max(0, Math.round((input.now.getTime() - seen) / 1000));
  }

  return {
    ...defaultView(),
    snapshot,
    now: clockOf(input.now),
    clockValid: true,
    online: input.serverOk,
    wifiConnected: input.wifiConnected,
    ssid: input.wifiSsid ?? '',
    ip: input.wifiIp ?? 'CONNECTED',
    rssi: input.wifiRssi ?? ASSUMED_RSSI,
    secondsSinceSync,
    pomodoroPhase: input.pomodoro.phase,
    pomodoroRunning: input.pomodoro.isRunning,
    pomodoroInProgress: input.pomodoro.isRunning || input.pomodoro.secondsRemaining < total,
    pomodoroRemaining: input.pomodoro.secondsRemaining,
    pomodoroTotal: total,
    ringLabel: input.ringingLabel ?? '',
    btName: 'Nova Speaker',
    // A Nova nobody has heard from yet is not "offline": it shows no "!".
    hideOfflineMarker: !input.deviceOffline && !input.serverOk,
  };
}
