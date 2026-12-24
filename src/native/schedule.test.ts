import test from 'node:test';
import assert from 'node:assert/strict';
import type { AlarmItem, CalendarEvent } from '../types/hub';
import {
  ALARM_CHANNEL_ID,
  EVENT_ID_BASE,
  IMMEDIATE_ID_BASE,
  MAX_PLANNED,
  MIN_FIRE_LEAD_MS,
  REMINDER_CHANNEL_ID,
  alarmNotificationId,
  eventNotificationId,
  eventStartDate,
  immediateNotificationId,
  isScheduledId,
  normalizeLeadMinutes,
  parseClock,
  planNotifications,
  stableHash,
} from './schedule';

const NOW = new Date(2026, 5, 10, 9, 0, 0); // 10 Jun 2026, 09:00 local

function alarm(id: string, time: string, enabled = true, label = ''): AlarmItem {
  return { id, time, label, enabled, tone: 'chime', rampSeconds: 0, lastTriggeredDate: null };
}

function event(id: string, startTime: string, extra: Partial<CalendarEvent> = {}): CalendarEvent {
  return { id, title: `Event ${id}`, startTime, endTime: '23:59', category: 'meeting', ...extra };
}

test('ids are stable and stay in their ranges', () => {
  assert.equal(stableHash('abc'), stableHash('abc'));
  assert.notEqual(stableHash('abc'), stableHash('abd'));
  for (const id of ['a', 'alarm-1', 'x'.repeat(200), '']) {
    const a = alarmNotificationId(id);
    assert.ok(a >= 1 && a <= 999_999, `alarm id ${a}`);
    const e = eventNotificationId(id);
    assert.ok(e >= EVENT_ID_BASE && e < IMMEDIATE_ID_BASE, `event id ${e}`);
    const n = immediateNotificationId(id);
    assert.ok(n >= IMMEDIATE_ID_BASE);
    assert.ok(isScheduledId(a) && isScheduledId(e) && !isScheduledId(n));
  }
  assert.equal(alarmNotificationId('alarm-1'), alarmNotificationId('alarm-1'));
});

test('parseClock accepts HH:MM only', () => {
  assert.deepEqual(parseClock('07:05'), { hour: 7, minute: 5 });
  assert.deepEqual(parseClock('7:05'), { hour: 7, minute: 5 });
  assert.equal(parseClock('24:00'), null);
  assert.equal(parseClock('12:60'), null);
  assert.equal(parseClock('noon'), null);
  assert.equal(parseClock(undefined), null);
});

test('normalizeLeadMinutes falls back to 5 and clamps', () => {
  assert.equal(normalizeLeadMinutes(undefined), 5);
  assert.equal(normalizeLeadMinutes(Number.NaN), 5);
  assert.equal(normalizeLeadMinutes(10), 10);
  assert.equal(normalizeLeadMinutes(0), 0);
  assert.equal(normalizeLeadMinutes(-4), 0);
  assert.equal(normalizeLeadMinutes(99999), 1440);
});

test('only enabled alarms with a valid time repeat daily', () => {
  const plan = planNotifications({
    alarms: [alarm('a', '06:30', true, 'Wake up'), alarm('b', '07:00', false), alarm('c', 'bad'), alarm('d', '22:15')],
    events: [],
    remindersEnabled: false,
    now: NOW,
  });
  assert.equal(plan.length, 2);
  assert.deepEqual(
    plan.map((p) => [p.title, p.body, p.channelId, p.daily]),
    [
      ['Wake up', 'Nova Hub alarm', ALARM_CHANNEL_ID, { hour: 6, minute: 30 }],
      ['Alarm', 'Nova Hub alarm', ALARM_CHANNEL_ID, { hour: 22, minute: 15 }],
    ],
  );
  assert.ok(plan.every((p) => p.kind === 'alarm' && p.at === undefined));
  assert.equal(plan[0].id, alarmNotificationId('a'));
});

test('many alarms all get distinct ids', () => {
  const ids = Array.from({ length: 300 }, (_, i) => `alarm-${i}`);
  const plan = planNotifications({
    alarms: ids.map((id) => alarm(id, '08:00')),
    events: [],
    remindersEnabled: false,
    now: NOW,
  });
  assert.equal(new Set(plan.map((p) => p.id)).size, 300);
});

test('event reminders are one-shot at start minus the lead time', () => {
  const plan = planNotifications({
    alarms: [],
    events: [event('e1', '10:00', { title: ' Standup ' })],
    remindersEnabled: true,
    leadMinutes: 10,
    now: NOW,
  });
  assert.equal(plan.length, 1);
  assert.equal(plan[0].kind, 'event');
  assert.equal(plan[0].title, 'Upcoming: Standup');
  assert.equal(plan[0].body, 'Starts at 10:00 AM');
  assert.equal(plan[0].daily, undefined);
  assert.equal(plan[0].at?.getTime(), new Date(2026, 5, 10, 9, 50).getTime());
  assert.ok(plan[0].id >= EVENT_ID_BASE);
});

test('the default lead is 5 minutes', () => {
  const [item] = planNotifications({ alarms: [], events: [event('e', '13:30')], remindersEnabled: true, now: NOW });
  assert.equal(item.at?.getTime(), new Date(2026, 5, 10, 13, 25).getTime());
  assert.equal(item.body, 'Starts at 1:30 PM');
});

test('no event reminders when reminders are off', () => {
  const plan = planNotifications({ alarms: [], events: [event('e', '10:00')], remindersEnabled: false, now: NOW });
  assert.deepEqual(plan, []);
});

test('all-day, past, too-late and unreadable events are skipped', () => {
  const plan = planNotifications({
    alarms: [],
    events: [
      event('allday', '00:00', { isAllDay: true }),
      event('past', '08:00'),
      event('reminder-time-passed', '09:03'), // 5 min lead would be 08:58
      event('later-today', '09:06'),
      event('in-47h', '08:00', { dateKey: '2026-06-12' }),
      event('in-49h', '10:00', { dateKey: '2026-06-12' }),
      event('broken', 'soon'),
    ],
    remindersEnabled: true,
    now: NOW,
  });
  assert.deepEqual(plan.map((p) => p.sourceId).sort(), ['in-47h', 'later-today']);
});

test('events are ordered by start time and listed once', () => {
  const plan = planNotifications({
    alarms: [],
    events: [event('b', '15:00'), event('a', '11:00'), event('a', '11:00')],
    remindersEnabled: true,
    now: NOW,
  });
  assert.deepEqual(plan.map((p) => p.sourceId), ['a', 'b']);
});

test('the same event on two dates gets two reminders', () => {
  const plan = planNotifications({
    alarms: [],
    events: [
      event('daily', '10:00', { dateKey: '2026-06-10' }),
      event('daily', '10:00', { dateKey: '2026-06-11' }),
    ],
    remindersEnabled: true,
    now: NOW,
  });
  assert.equal(plan.length, 2);
  assert.notEqual(plan[0].id, plan[1].id);
});

test('eventStartDate uses the event date, or today when it has none', () => {
  assert.equal(eventStartDate(event('x', '14:45'), NOW)?.getTime(), new Date(2026, 5, 10, 14, 45).getTime());
  assert.equal(
    eventStartDate(event('x', '14:45', { dateKey: '2026-07-01' }), NOW)?.getTime(),
    new Date(2026, 6, 1, 14, 45).getTime(),
  );
  assert.equal(eventStartDate(event('x', '14:45', { isAllDay: true }), NOW), null);
});

test('a reminder must fire more than 5 seconds from now', () => {
  const plan = (now: Date) =>
    planNotifications({ alarms: [], events: [event('e', '09:05')], remindersEnabled: true, now });
  assert.equal(MIN_FIRE_LEAD_MS, 5_000);
  // The 5 min lead makes this reminder fire at 09:00:00.
  assert.equal(plan(new Date(2026, 5, 10, 8, 59, 56)).length, 0);
  assert.equal(plan(new Date(2026, 5, 10, 8, 59, 55)).length, 0);
  assert.equal(plan(new Date(2026, 5, 10, 8, 59, 54)).length, 1);
});

test('the plan is capped at 400, alarms first and then the soonest events', () => {
  const alarms = Array.from({ length: 300 }, (_, i) => alarm(`a${i}`, '08:00'));
  const events = Array.from({ length: 200 }, (_, i) =>
    event(`e${i}`, `${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`, {
      dateKey: '2026-06-11',
    }),
  ).reverse();
  const plan = planNotifications({ alarms, events, remindersEnabled: true, now: NOW });
  assert.equal(MAX_PLANNED, 400);
  assert.equal(plan.length, 400);
  assert.equal(plan.filter((p) => p.kind === 'alarm').length, 300);
  const kept = plan.filter((p) => p.kind === 'event').map((p) => p.sourceId);
  assert.deepEqual(kept, Array.from({ length: 100 }, (_, i) => `e${i}`));
  assert.equal(new Set(plan.map((p) => p.id)).size, 400);
});

test('more than 400 alarms are cut to 400 and event reminders use the reminder channel', () => {
  const many = planNotifications({
    alarms: Array.from({ length: 450 }, (_, i) => alarm(`a${i}`, '08:00')),
    events: [event('e', '10:00')],
    remindersEnabled: true,
    now: NOW,
  });
  assert.equal(many.length, 400);
  assert.ok(many.every((p) => p.kind === 'alarm'));
  const [item] = planNotifications({ alarms: [], events: [event('e', '10:00')], remindersEnabled: true, now: NOW });
  assert.equal(item.channelId, REMINDER_CHANNEL_ID);
});
