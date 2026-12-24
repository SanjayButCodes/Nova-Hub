// Sample app data for the LCD preview tests (not a test itself).
import type { AlarmItem, CalendarEvent, GoogleTaskItem, HabitItem, PomodoroState } from '../types/hub';
import { analyzeSchedule } from './deskLogic';
import type { LcdPreviewInput } from './lcdPreview';

const events: CalendarEvent[] = [
  { id: '1', title: 'Morning Standup', startTime: '09:00', endTime: '09:30', category: 'meeting' },
  { id: '2', title: 'Design Review', startTime: '11:00', endTime: '11:45', category: 'meeting' },
  { id: '3', title: 'Deep Work Block with a long name', startTime: '13:30', endTime: '15:00', category: 'focus' },
];

const tasks: GoogleTaskItem[] = [
  { id: 't1', title: 'Review project notes', status: 'needsAction', taskListId: 'l' },
  { id: 't2', title: 'Done thing', status: 'completed', taskListId: 'l' },
];

const habits: HabitItem[] = [
  { id: 'h1', title: 'Drink water', streak: 3, completedToday: true, createdAt: '2026-12-01' },
  { id: 'h2', title: 'Stretch', streak: 0, completedToday: false, createdAt: '2026-12-01' },
];

const alarms: AlarmItem[] = [
  { id: 'a1', time: '07:30', label: 'Wake up', enabled: true, tone: 'chime', rampSeconds: 0, lastTriggeredDate: null },
  { id: 'a2', time: '06:00', label: 'Off', enabled: false, tone: 'chime', rampSeconds: 0, lastTriggeredDate: null },
];

export const IDLE_POMODORO: PomodoroState = {
  phase: 'focus',
  focusMinutes: 25,
  breakMinutes: 5,
  secondsRemaining: 25 * 60,
  isRunning: false,
};

/** Wednesday 10:15, a connected Nova, partly cloudy weather. */
export function previewInput(overrides: Partial<LcdPreviewInput> = {}): LcdPreviewInput {
  const now = new Date('2026-12-23T10:15:00');
  return {
    now,
    schedule: analyzeSchedule(events, 10 * 60 + 15),
    tasks,
    habits,
    weather: {
      tempC: 20.4,
      feelsLikeC: 19.6,
      condition: 'Partly cloudy',
      highC: 24,
      lowC: 16,
      location: 'Kolkata',
      windKmh: 7,
      precipChancePct: 30,
    },
    alarms,
    pomodoro: IDLE_POMODORO,
    googleLinked: true,
    ringingLabel: null,
    deviceOffline: false,
    wifiSsid: 'HomeNet',
    wifiConnected: true,
    serverOk: true,
    lastSeenAt: new Date(now.getTime() - 42_000).toISOString(),
    ...overrides,
  };
}
