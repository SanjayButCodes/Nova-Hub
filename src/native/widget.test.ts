import test from 'node:test';
import assert from 'node:assert/strict';
import type { AlarmItem, CalendarEvent } from '../types/hub';
import { buildWidgetData, widgetCacheKey } from './widget';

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
