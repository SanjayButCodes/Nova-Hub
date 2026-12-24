import test from 'node:test';
import assert from 'node:assert/strict';
import type { AlarmItem, CalendarEvent, GoogleTaskItem, HabitItem } from '../types/hub';
import {
  buildFocusWidget,
  buildHabitsWidget,
  buildNovaStatusWidget,
  buildTasksWidget,
  buildWidgetData,
  buildWidgetPayload,
  resetFocusAnchor,
  widgetCacheKey,
} from './widget';

const NOW = new Date(2026, 5, 10, 9, 0, 0);

function alarm(id: string, time: string, enabled = true, label = ''): AlarmItem {
  return { id, time, label, enabled, tone: 'chime', rampSeconds: 0, lastTriggeredDate: null };
}

function event(id: string, startTime: string, extra: Partial<CalendarEvent> = {}): CalendarEvent {
  return { id, title: `Event ${id}`, startTime, endTime: '23:59', category: 'meeting', ...extra };
}

test('empty input gives an empty widget', () => {
  assert.deepEqual(buildWidgetData([], [], NOW), {
    alarmLabel: null,
    alarmTime: null,
    eventTitle: null,
    eventTime: null,
    updatedAt: NOW.getTime(),
  });
});

test('picks the soonest enabled alarm after now', () => {
  const data = buildWidgetData(
    [alarm('a', '07:00', true, 'Early'), alarm('b', '12:30', true, 'Lunch'), alarm('c', '10:00', false, 'Off'), alarm('d', '18:00')],
    [],
    NOW,
  );
  assert.equal(data.alarmLabel, 'Lunch');
  assert.equal(data.alarmTime, '12:30');
});

test('an alarm earlier than now means tomorrow, which is still within 24 h', () => {
  const data = buildWidgetData([alarm('a', '07:05', true, 'Wake')], [], NOW);
  assert.equal(data.alarmLabel, 'Wake');
  assert.equal(data.alarmTime, '07:05');
});

test('an alarm at exactly now counts as tomorrow', () => {
  const data = buildWidgetData([alarm('a', '09:00', true, 'Now'), alarm('b', '20:00', true, 'Evening')], [], NOW);
  assert.equal(data.alarmLabel, 'Evening');
});

test('unlabeled alarms show as Alarm, bad times are ignored', () => {
  const data = buildWidgetData([alarm('a', '25:00'), alarm('b', '9:05')], [], NOW);
  assert.equal(data.alarmLabel, 'Alarm');
  assert.equal(data.alarmTime, '09:05');
});

test('picks the next timed event that has not started today', () => {
  const data = buildWidgetData(
    [],
    [
      event('past', '08:00'),
      event('allday', '00:00', { isAllDay: true }),
      event('tomorrow', '09:30', { dateKey: '2026-06-11' }),
      event('late', '16:00'),
      event('soon', '11:15', { title: ' Design review ' }),
    ],
    NOW,
  );
  assert.equal(data.eventTitle, 'Design review');
  assert.equal(data.eventTime, '11:15');
});

test('the cache key changes with the minute so a passed event leaves the widget', () => {
  const events = [event('soon', '09:30')];
  const at = (minute: number, second = 0) => buildWidgetData([], events, new Date(2026, 5, 10, 9, minute, second));
  assert.equal(widgetCacheKey(at(1, 5)), widgetCacheKey(at(1, 50)));
  assert.notEqual(widgetCacheKey(at(1)), widgetCacheKey(at(2)));
  // After 09:30 the event is gone, and so is its key.
  assert.equal(at(31).eventTitle, null);
  assert.notEqual(widgetCacheKey(at(29)), widgetCacheKey(at(31)));
});

test('an event that already started is not shown', () => {
  const data = buildWidgetData([], [event('now', '09:00'), event('earlier', '08:59')], NOW);
  assert.equal(data.eventTitle, null);
  assert.equal(data.eventTime, null);
});

function task(id: string, title: string, extra: Partial<GoogleTaskItem> = {}): GoogleTaskItem {
  return { id, title, status: 'needsAction', taskListId: 'l', ...extra };
}

function habit(id: string, title: string, completedToday: boolean): HabitItem {
  return { id, title, streak: 0, completedToday, createdAt: '2026-01-01T00:00:00Z' };
}

test('tasks widget counts open tasks and lists the three next titles, due dates first', () => {
  const data = buildTasksWidget([
    task('a', 'No date'),
    task('b', 'Done already', { status: 'completed' }),
    task('c', ' Later ', { due: '2026-06-20T00:00:00.000Z' }),
    task('d', 'Soon', { due: '2026-06-11T00:00:00.000Z' }),
    task('e', 'Second undated'),
  ]);
  assert.equal(data.open, 4);
  assert.deepEqual(data.items, ['Soon', 'Later', 'No date']);
  assert.deepEqual(buildTasksWidget([]), { open: 0, items: [] });
});

test('habits widget shows done/total and lists unfinished habits first', () => {
  const data = buildHabitsWidget([habit('a', 'Read', true), habit('b', 'Run', false), habit('c', 'Water', false), habit('d', 'Stretch', true)]);
  assert.equal(data.done, 2);
  assert.equal(data.total, 4);
  assert.deepEqual(data.items, ['Run', 'Water', 'Read']);
  assert.deepEqual(buildHabitsWidget([]), { done: 0, total: 0, items: [] });
});

test('nova widget reports wifi only while connected and parses the last seen time', () => {
  const base = { isOnline: true, wifiConnected: true, connectedWifi: ' Home ', lastSeenAt: '2026-06-10T08:55:00.000Z' };
  assert.deepEqual(buildNovaStatusWidget(base), { online: true, wifi: 'Home', lastSeenAt: Date.parse('2026-06-10T08:55:00.000Z') });
  assert.equal(buildNovaStatusWidget({ ...base, wifiConnected: false }).wifi, null);
  assert.equal(buildNovaStatusWidget({ ...base, lastSeenAt: null }).lastSeenAt, null);
  assert.equal(buildNovaStatusWidget({ ...base, lastSeenAt: 'garbage' }).lastSeenAt, null);
});

test('focus widget keeps one end time while the same running timer is re-sent', () => {
  resetFocusAnchor();
  const t0 = NOW.getTime();
  const first = buildFocusWidget({ phase: 'focus', isRunning: true, secondsRemaining: 1500 }, t0);
  assert.equal(first.running, true);
  assert.equal(first.endsAt, t0 + 1500_000);
  const later = buildFocusWidget({ phase: 'focus', isRunning: true, secondsRemaining: 1500 }, t0 + 60_000);
  assert.equal(later.endsAt, t0 + 1500_000);
  assert.equal(later.remainingSeconds, 1440);
  // A new remaining value (resync from the Nova) starts a new anchor.
  const resync = buildFocusWidget({ phase: 'focus', isRunning: true, secondsRemaining: 600 }, t0 + 120_000);
  assert.equal(resync.endsAt, t0 + 720_000);
});

test('focus widget is static when paused, idle or already over', () => {
  resetFocusAnchor();
  const t0 = NOW.getTime();
  assert.deepEqual(buildFocusWidget({ phase: 'break', isRunning: false, secondsRemaining: 300 }, t0), {
    phase: 'break',
    running: false,
    endsAt: null,
    remainingSeconds: 300,
  });
  buildFocusWidget({ phase: 'focus', isRunning: true, secondsRemaining: 60 }, t0);
  const over = buildFocusWidget({ phase: 'focus', isRunning: true, secondsRemaining: 60 }, t0 + 90_000);
  assert.equal(over.running, false);
  assert.equal(over.endsAt, null);
  assert.equal(over.remainingSeconds, 0);
});

test('the full payload keeps the old fields and the cache key sees the new ones', () => {
  resetFocusAnchor();
  const src = {
    alarms: [alarm('a', '12:30', true, 'Lunch')],
    events: [],
    pomodoro: { phase: 'focus' as const, isRunning: false, secondsRemaining: 1500 },
    tasks: [task('t', 'Write')],
    habits: [habit('h', 'Read', false)],
    novaStatus: { isOnline: false, wifiConnected: false, connectedWifi: null, lastSeenAt: null },
  };
  const a = buildWidgetPayload(src, NOW);
  assert.equal(a.alarmLabel, 'Lunch');
  assert.equal(a.tasks?.open, 1);
  assert.equal(a.habits?.total, 1);
  assert.equal(a.nova?.online, false);
  const b = buildWidgetPayload({ ...src, tasks: [task('t', 'Write'), task('u', 'Call')] }, NOW);
  assert.notEqual(widgetCacheKey(a), widgetCacheKey(b));
});
