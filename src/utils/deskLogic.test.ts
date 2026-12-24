import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addAlarmItem,
  addHabitItem,
  analyzeSchedule,
  buildBriefingCacheKey,
  buildEsp32Payload,
  buildLocalBriefing,
  calculateHabitProgress,
  clampPomodoroMinutes,
  computeEffectiveLcdBrightness,
  DEFAULT_BREAK_MINUTES,
  DEFAULT_FOCUS_MINUTES,
  deleteAlarmItem,
  deleteHabitItem,
  describeNovaEvent,
  findDueAlarm,
  findNextEnabledAlarm,
  formatCountdown,
  getDefaultEsp32Config,
  getGreeting,
  getLocalDateKey,
  getScheduleDateRange,
  groupCalendarEventsByDate,
  isBriefingCacheValid,
  isDeviceOfflineBeyondThreshold,
  isNightDimWindow,
  normalizeAlarmTimeInput,
  rolloverHabits,
  setWifiNetworkPriority,
  shiftDateKey,
  shortCondition,
  stepPomodoro,
  stripEmojisAndNormalize,
  to24HourTime,
  toggleAlarmItem,
  toggleHabitItem,
  validateHotspotRedirectUrl,
} from './deskLogic';
import { buildBackendCommand } from '../services/esp32CommandBridge';
import { mapGoogleCalendarEvents } from './calendarMapping';
import type { AlarmItem, BriefingData, CalendarEvent, HabitItem } from '../types/hub';

test('getGreeting matches time of day', () => {
  assert.equal(getGreeting(new Date('2026-12-17T08:30:00')), 'Good morning');
  assert.equal(getGreeting(new Date('2026-12-17T14:00:00')), 'Good afternoon');
  assert.equal(getGreeting(new Date('2026-12-17T19:30:00')), 'Good evening');
});

test('analyzeSchedule identifies past, current, next up, and remaining counts', () => {
  const events: CalendarEvent[] = [
    { id: '2', title: 'Design Review', startTime: '11:00', endTime: '11:45', category: 'meeting' },
    { id: '1', title: 'Morning Standup', startTime: '09:00', endTime: '09:30', category: 'meeting' },
    { id: '3', title: 'Deep Work Block', startTime: '13:30', endTime: '15:00', category: 'focus' },
  ];

  const analysis = analyzeSchedule(events, 10 * 60 + 15);
  assert.equal(analysis.events[0].id, '1');
  assert.equal(analysis.events[0].status, 'past');
  assert.equal(analysis.events[1].id, '2');
  assert.equal(analysis.events[1].isNextUp, true);
  assert.equal(analysis.nextUpEvent?.id, '2');
  assert.equal(analysis.remainingCount, 2);
});

test('mapGoogleCalendarEvents filters cancelled events', () => {
  const mapped = mapGoogleCalendarEvents([
    {
      id: 'c1',
      summary: 'Deep Work Block',
      start: { dateTime: '2026-12-17T09:00:00' },
      end: { dateTime: '2026-12-17T10:30:00' },
    },
    {
      id: 'c2',
      summary: 'Cancelled Meeting',
      status: 'cancelled',
      start: { dateTime: '2026-12-17T11:00:00' },
      end: { dateTime: '2026-12-17T11:30:00' },
    },
  ]);

  assert.equal(mapped.length, 1);
  assert.equal(mapped[0].category, 'focus');
});

test('habit operations work predictably', () => {
  const initial: HabitItem[] = [
    { id: 'h1', title: 'Hydrate 500ml', streak: 5, completedToday: true, createdAt: '2026-12-01' },
    { id: 'h2', title: 'Inbox Zero', streak: 2, completedToday: false, createdAt: '2026-12-01' },
  ];

  assert.deepEqual(calculateHabitProgress(initial), { completed: 1, total: 2, percentage: 50 });
  const toggled = toggleHabitItem(initial, 'h2');
  assert.equal(toggled[1].completedToday, true);
  assert.equal(toggled[1].streak, 3);

  const validAdd = addHabitItem(initial, 'Evening Stretch');
  assert.equal(validAdd.error, null);
  assert.equal(validAdd.habits.length, 3);

  const afterDelete = deleteHabitItem(validAdd.habits, 'h1');
  assert.equal(afterDelete.length, 2);
});

test('Nova 16x2 LCD payload enforces 16 chars per line, natural voice, and WAKE UP alarm state', () => {
  assert.equal(stripEmojisAndNormalize('☕ Coffee & Focus 🚀'), 'Coffee and Focus');

  const briefing: BriefingData = {
    id: 'b1',
    weather: {
      tempC: 16,
      condition: 'Partly Cloudy ☁️',
      highC: 19,
      lowC: 10,
      location: 'Seattle',
      windKmh: 12,
    },
    summaryLine: 'Steady day with two focus windows.',
    highlights: ['Quiet commute expected.'],
    tips: ['Keep a glass of water nearby during deep work.'],
    source: 'ai',
    updatedAt: '2026-12-17T06:00:00Z',
  };

  const habits: HabitItem[] = [
    { id: '1', title: '💧 Drink Water', streak: 4, completedToday: true, createdAt: '2026-12-01' },
  ];

  const schedule = analyzeSchedule(
    [{ id: 'e1', title: '🚀 Launch Readiness Sync', startTime: '09:30', endTime: '10:00', category: 'meeting' }],
    8 * 60,
  );

  const normalPayload = buildEsp32Payload({
    now: new Date('2026-12-17T08:00:00'),
    schedule,
    habits,
    briefing,
  });

  assert.equal(normalPayload.lcdLines.length, 2);
  for (const line of normalPayload.lcdLines) {
    assert.equal(line.length <= 16, true);
    assert.equal(/[^\x20-\x7E]/.test(line), false);
  }
  assert.ok(normalPayload.voiceScript.includes('It is 16 degrees'));

  const aiVoicePayload = buildEsp32Payload({
    now: new Date('2026-12-17T08:00:00'),
    schedule,
    habits,
    briefing: {
      ...briefing,
      weather: null,
      voiceScript: 'Good morning! Drink water before your 9:30 AM sync.',
    },
  });
  assert.equal(aiVoicePayload.lcdLines[0], '08:00 NOVA');
  assert.equal(aiVoicePayload.voiceScript, 'Good morning! Drink water before your 9:30 AM sync.');

  const alarmPayload = buildEsp32Payload({
    now: new Date('2026-12-17T08:00:00'),
    schedule,
    habits,
    briefing,
    isAlarmFiring: true,
  });

  assert.equal(alarmPayload.lcdLines[0], '*** WAKE UP! ***');
  assert.equal(alarmPayload.lcdLines[1], 'DISMISS FOR BRF');
});

test('shortCondition gives the same LCD words as the firmware', () => {
  // The same table is in firmware/nova/test/test_core.cpp (testShortCondition).
  const table: Array<[string, string]> = [
    ['Clear Sky', 'CLEAR'],
    ['Clear Night', 'CLEAR'],
    ['Mostly Clear', 'CLEAR'],
    ['Mainly clear', 'CLEAR'],
    ['Sunny', 'CLEAR'],
    ['Partly Cloudy', 'PCLDY'],
    ['Mainly cloudy', 'PCLDY'],
    ['Overcast', 'CLOUD'],
    ['Cloudy', 'CLOUD'],
    ['Foggy', 'FOG'],
    ['Mist', 'FOG'],
    ['Haze', 'FOG'],
    ['Light Drizzle', 'RAIN'],
    ['Freezing Drizzle', 'RAIN'],
    ['Light Rain', 'RAIN'],
    ['Heavy Rain', 'RAIN'],
    ['Freezing Rain', 'RAIN'],
    ['Rain Showers', 'RAIN'],
    ['Snow', 'SNOW'],
    ['Snow Showers', 'SNOW'],
    ['Sleet', 'SNOW'],
    ['Hail', 'SNOW'],
    ['Thunderstorm', 'STORM'],
    ['Thunderstorm with hail', 'STORM'],
    ['Mild', 'MILD'],
    ['Windy', 'WINDY'],
    ['Blustery day', 'BLUST'],
    ['  ', ''],
  ];
  for (const [input, expected] of table) {
    assert.equal(shortCondition(input), expected, input);
  }
});

test('Nova LCD preview shows ALL CLEAR and LINK GOOGLE like the firmware', () => {
  const briefing: BriefingData = {
    id: 'b2',
    weather: null,
    summaryLine: '',
    highlights: [],
    tips: [],
    source: 'weather-only',
    updatedAt: '2026-12-17T06:00:00Z',
  };
  const schedule = analyzeSchedule([], 8 * 60);
  const base = { now: new Date('2026-12-17T08:00:00'), schedule, briefing };
  const habit: HabitItem = { id: '1', title: 'Water', streak: 1, completedToday: true, createdAt: '2026-12-01' };

  assert.equal(buildEsp32Payload({ ...base, habits: [] }).lcdLines[1], 'ALL CLEAR');
  assert.equal(buildEsp32Payload({ ...base, habits: [habit] }).lcdLines[1], 'HABITS 1/1 OK');
  assert.equal(buildEsp32Payload({ ...base, habits: [habit], googleLinked: false }).lcdLines[1], 'LINK GOOGLE');
});

test('Pomodoro steps with custom limits and transitions between focus and break', () => {
  assert.equal(clampPomodoroMinutes(0, DEFAULT_FOCUS_MINUTES, 90), 1);
  assert.equal(clampPomodoroMinutes(120, DEFAULT_FOCUS_MINUTES, 90), 90);
  assert.equal(clampPomodoroMinutes(40, DEFAULT_FOCUS_MINUTES, 90), 40);

  assert.equal(formatCountdown(DEFAULT_FOCUS_MINUTES * 60), '25:00');
  assert.equal(formatCountdown(DEFAULT_BREAK_MINUTES * 60), '05:00');

  const done = stepPomodoro({
    phase: 'focus',
    focusMinutes: 45,
    breakMinutes: 10,
    secondsRemaining: 1,
    isRunning: true,
  });
  assert.equal(done.completedPhase, 'focus');
  assert.equal(done.nextState.phase, 'break');
  assert.equal(done.nextState.secondsRemaining, 10 * 60);
  assert.equal(done.nextState.isRunning, false);
});

test('buildBackendCommand creates structured command envelopes', () => {
  const cmd = buildBackendCommand('POMODORO_CONFIG', { focusMinutes: 40, breakMinutes: 10 });
  assert.equal(cmd.command, 'POMODORO_CONFIG');
  assert.equal(cmd.payload.focusMinutes, 40);
  assert.equal(cmd.payload.breakMinutes, 10);
});

test('Multi-alarm helpers add, toggle, delete, and fire once per day at matching HH:MM', () => {
  const now = new Date('2026-12-17T07:00:12');
  const addedRes = addAlarmItem([], '07:00', 'Morning Stretch');
  assert.equal(addedRes.error, null);
  assert.equal(addedRes.alarms.length, 1);

  const secondAdd = addAlarmItem(addedRes.alarms, '06:30', 'Early Wake');
  assert.equal(secondAdd.alarms[0].time, '06:30');

  assert.equal(findDueAlarm(secondAdd.alarms, now)?.id, addedRes.alarms[0].id);

  const fired: AlarmItem[] = secondAdd.alarms.map((a) =>
    a.id === addedRes.alarms[0].id ? { ...a, lastTriggeredDate: '2026-12-17' } : a,
  );
  assert.equal(findDueAlarm(fired, now), null);

  const toggled = toggleAlarmItem(fired, secondAdd.alarms[0].id);
  assert.equal(toggled[0].enabled, false);

  const removed = deleteAlarmItem(toggled, secondAdd.alarms[0].id);
  assert.equal(removed.length, 1);
});

test('Wi-Fi priority list reordering and hotspot redirect validation work cleanly', () => {
  const initial = [
    { id: 'w1', ssid: 'Home_5G', password: 'p1', priority: 1 },
    { id: 'w2', ssid: 'Office', password: 'p2', priority: 2 },
    { id: 'w3', ssid: 'Hotspot', password: 'p3', priority: 3 },
  ];

  const reordered = setWifiNetworkPriority(initial, 'w3', 1);
  assert.deepEqual(
    reordered.map((n) => ({ ssid: n.ssid, priority: n.priority })),
    [
      { ssid: 'Hotspot', priority: 1 },
      { ssid: 'Home_5G', priority: 2 },
      { ssid: 'Office', priority: 3 },
    ],
  );

  const okUrl = validateHotspotRedirectUrl('https://novahub.local/setup');
  assert.equal(okUrl.error, null);
  assert.equal(okUrl.url, 'https://novahub.local/setup');

  const emptyUrl = validateHotspotRedirectUrl('   ');
  assert.equal(emptyUrl.error, null);
  assert.equal(emptyUrl.url, '');

  const badUrl = validateHotspotRedirectUrl('javascript:alert(1)');
  assert.ok(badUrl.error);
});

test('briefing cache key & TTL validity respect user, location, needs, day, and expiry', () => {
  const now = new Date('2026-12-17T08:00:00Z');
  const dateKey = getLocalDateKey(now);
  const keyA = buildBriefingCacheKey({
    uid: 'u1',
    dateKey,
    locationMode: 'city',
    city: ' Hyderabad ',
    needs: 'Stay hydrated',
  });
  const keyB = buildBriefingCacheKey({
    uid: 'u1',
    dateKey,
    locationMode: 'city',
    city: 'hyderabad',
    needs: 'stay hydrated',
  });
  const keyOtherCity = buildBriefingCacheKey({
    uid: 'u1',
    dateKey,
    locationMode: 'city',
    city: 'Seattle',
    needs: 'stay hydrated',
  });

  assert.equal(keyA, keyB);
  assert.notEqual(keyA, keyOtherCity);

  const savedAtMs = now.getTime();
  assert.equal(
    isBriefingCacheValid({
      cachedKey: keyA,
      expectedKey: keyB,
      savedAtMs,
      nowMs: savedAtMs + 30 * 60 * 1000,
    }),
    true,
  );
  assert.equal(
    isBriefingCacheValid({
      cachedKey: keyA,
      expectedKey: keyB,
      savedAtMs,
      nowMs: savedAtMs + 3 * 60 * 60 * 1000,
    }),
    false,
  );
  assert.equal(
    isBriefingCacheValid({
      cachedKey: keyA,
      expectedKey: keyOtherCity,
      savedAtMs,
      nowMs: savedAtMs + 1000,
    }),
    false,
  );
});

test('getScheduleDateRange & groupCalendarEventsByDate support later calendar views', () => {
  const base = new Date('2026-12-17T08:00:00');
  const tomorrowRange = getScheduleDateRange('tomorrow', base);
  assert.equal(getLocalDateKey(tomorrowRange.start), '2026-12-18');
  assert.equal(getLocalDateKey(tomorrowRange.end), '2026-12-18');

  const weekRange = getScheduleDateRange('week', base);
  assert.equal(getLocalDateKey(weekRange.start), '2026-12-18');
  assert.equal(getLocalDateKey(weekRange.end), '2026-12-24');

  const customRange = getScheduleDateRange('date', base, '2026-12-29');
  assert.equal(getLocalDateKey(customRange.start), '2026-12-29');

  const grouped = groupCalendarEventsByDate([
    { id: '2', title: 'Later Standup', startTime: '11:00', endTime: '11:30', dateKey: '2026-12-19', category: 'meeting' },
    { id: '1', title: 'Early Sync', startTime: '09:00', endTime: '09:30', dateKey: '2026-12-18', category: 'meeting' },
    { id: '3', title: 'Morning Call', startTime: '08:00', endTime: '08:30', dateKey: '2026-12-19', category: 'meeting' },
  ]);

  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].dateKey, '2026-12-18');
  assert.equal(grouped[1].dateKey, '2026-12-19');
  assert.equal(grouped[1].events[0].id, '3');
});

test('createRandomNovaFlightPath produces distinct curved paths anchored to target', async () => {
  const { createRandomNovaFlightPath } = await import('./deskLogic');
  const p1 = createRandomNovaFlightPath({
    startX: 200,
    startY: 300,
    endX: 850,
    endY: 820,
    viewportWidth: 1200,
    viewportHeight: 900,
    rng: () => 0.15,
  });
  const p2 = createRandomNovaFlightPath({
    startX: 200,
    startY: 300,
    endX: 850,
    endY: 820,
    viewportWidth: 1200,
    viewportHeight: 900,
    rng: () => 0.85,
  });
  assert.ok(p1.d.startsWith('M 200.0 300.0 C '));
  assert.ok(p1.d.endsWith('850.0 820.0'));
  assert.equal((p1.d.match(/ C /g) || []).length, 1);
  assert.notEqual(p1.d, p2.d);
});

test('sanitizeCommandPayloadForDisplay redacts Wi-Fi password before UI logging', async () => {
  const { sanitizeCommandPayloadForDisplay } = await import(
    '../services/esp32CommandBridge'
  );
  const redacted = sanitizeCommandPayloadForDisplay('WIFI_CONNECT', {
    ssid: 'Home_5G',
    password: 'super-secret-password',
  });
  assert.equal(redacted.ssid, 'Home_5G');
  assert.equal(redacted.password, '••••••••');

  const passthrough = sanitizeCommandPayloadForDisplay('BLUETOOTH_MODE', {
    enabled: true,
    wifiOff: true,
    bluetoothOn: true,
  });
  assert.equal(passthrough.enabled, true);
});

test('Alarm tone, gradual volume ramp-up, and MAX_ALARMS cap are enforced cleanly', () => {
  const res = addAlarmItem([], '06:45', 'Sunrise', 'birds', 30);
  assert.equal(res.error, null);
  assert.equal(res.added?.tone, 'birds');
  assert.equal(res.added?.rampSeconds, 30);

  let twenty: AlarmItem[] = [];
  for (let i = 0; i < 20; i++) {
    const step = addAlarmItem(twenty, `07:${String(i).padStart(2, '0')}`, `A${i}`);
    assert.equal(step.error, null);
    twenty = step.alarms;
  }
  const overCap = addAlarmItem(twenty, '08:00', 'Extra');
  assert.ok(overCap.error);
  assert.equal(overCap.alarms.length, 20);
});

test('findNextEnabledAlarm identifies upcoming enabled alarm across midnight', () => {
  const alarms: AlarmItem[] = [
    { id: 'a1', time: '06:30', label: 'Gym', enabled: true, tone: 'classic', rampSeconds: 0, lastTriggeredDate: null },
    { id: 'a2', time: '08:45', label: 'Standup', enabled: false, tone: 'chime', rampSeconds: 20, lastTriggeredDate: null },
    { id: 'a3', time: '14:15', label: 'Stretch Break 🚀', enabled: true, tone: 'bell', rampSeconds: 15, lastTriggeredDate: null },
  ];

  const morning = new Date('2026-12-17T09:10:00');
  assert.equal(findNextEnabledAlarm(alarms, morning)?.id, 'a3');

  const lateNight = new Date('2026-12-17T23:00:00');
  assert.equal(findNextEnabledAlarm(alarms, lateNight)?.id, 'a1');
});

test('Auto-dim LCD handles midnight wraparound, idle dim timeout, and disabled state', () => {
  const cfg = getDefaultEsp32Config();
  assert.equal(isNightDimWindow(new Date('2026-12-17T23:30:00'), '22:00', '07:00'), true);
  assert.equal(isNightDimWindow(new Date('2026-12-17T05:45:00'), '22:00', '07:00'), true);
  assert.equal(isNightDimWindow(new Date('2026-12-17T12:00:00'), '22:00', '07:00'), false);

  const noon = new Date('2026-12-17T12:00:00');
  assert.equal(computeEffectiveLcdBrightness(cfg, noon, 5), cfg.dayBrightnessPct);
  assert.equal(computeEffectiveLcdBrightness(cfg, noon, cfg.idleDimSeconds), cfg.nightBrightnessPct);
  assert.equal(computeEffectiveLcdBrightness({ ...cfg, autoDimEnabled: false }, new Date('2026-12-17T23:30:00'), 300), cfg.dayBrightnessPct);
});

test('Watchdog offline detection flags silent device beyond threshold unless in Bluetooth/Hotspot mode', () => {
  const nowMs = Date.parse('2026-12-17T12:05:00.000Z');
  const staleSeen = '2026-12-17T12:02:00.000Z'; // 180s ago
  const freshSeen = '2026-12-17T12:04:40.000Z'; // 20s ago

  assert.equal(isDeviceOfflineBeyondThreshold(staleSeen, nowMs, 90, false, false), true);
  assert.equal(isDeviceOfflineBeyondThreshold(freshSeen, nowMs, 90, false, false), false);
  assert.equal(isDeviceOfflineBeyondThreshold(staleSeen, nowMs, 90, true, false), false);
  assert.equal(isDeviceOfflineBeyondThreshold(staleSeen, nowMs, 90, false, true), false);
  assert.equal(isDeviceOfflineBeyondThreshold(null, nowMs, 90, false, false), false);
});

test('describeNovaEvent logs alarm and timer events, and only a dismissed or snoozed alarm ends the firing state', () => {
  assert.deepEqual(describeNovaEvent('ALARM_DISMISSED'), {
    message: 'Alarm dismissed on the Nova',
    category: 'alarm',
    endsFiringAlarm: true,
  });
  assert.deepEqual(describeNovaEvent('ALARM_SNOOZED'), {
    message: 'Alarm snoozed on the Nova',
    category: 'alarm',
    endsFiringAlarm: true,
  });
  assert.deepEqual(describeNovaEvent('ALARM_RINGING'), {
    message: 'Alarm ringing on the Nova',
    category: 'alarm',
    endsFiringAlarm: false,
  });
  assert.deepEqual(describeNovaEvent('POMODORO_PHASE_DONE'), {
    message: 'Pomodoro phase finished on the Nova',
    category: 'pomodoro',
    endsFiringAlarm: false,
    endsPomodoroPhase: true,
  });
});

test('describeNovaEvent ignores every other event, including ones App handles itself', () => {
  const ignored = [
    'BOOT',
    'WIFI_CONNECTED',
    'WIFI_CONNECT_FAILED',
    'BLUETOOTH_EXITED',
    'HOTSPOT_EXITED',
    'BLUETOOTH_MODE_ENABLED',
    'alarm_dismissed',
    'constructor',
    '',
    null,
  ];
  for (const event of ignored) {
    assert.equal(describeNovaEvent(event), null, String(event));
  }
});

test('normalizeAlarmTimeInput parses 24h, seconds, and 12h AM/PM inputs reliably', () => {
  assert.equal(normalizeAlarmTimeInput('7:30'), '07:30');
  assert.equal(normalizeAlarmTimeInput('07:30:45'), '07:30');
  assert.equal(normalizeAlarmTimeInput('7:30 pm'), '19:30');
  assert.equal(normalizeAlarmTimeInput('12:05 am'), '00:05');
  assert.equal(normalizeAlarmTimeInput('12:05 pm'), '12:05');
  assert.equal(normalizeAlarmTimeInput('25:99'), null);
  assert.equal(normalizeAlarmTimeInput(''), null);

  const singleDigit = addAlarmItem([], '7:45', 'Coffee');
  assert.equal(singleDigit.error, null);
  assert.equal(singleDigit.added?.time, '07:45');
});

test('createRandomNovaFlightPath arcs upward cleanly when targeting desktop top navigation', async () => {
  const { createRandomNovaFlightPath } = await import('./deskLogic');
  const upward = createRandomNovaFlightPath({
    startX: 320,
    startY: 540,
    endX: 880,
    endY: 36,
    viewportWidth: 1440,
    viewportHeight: 900,
    rng: () => 0.4,
  });
  assert.ok(upward.d.startsWith('M 320.0 540.0 C '));
  assert.ok(upward.d.endsWith('880.0 36.0'));
  assert.equal((upward.d.match(/ C /g) || []).length, 1);
});

test('to24HourTime converts 12-hour selector values reliably across AM/PM boundaries', () => {
  assert.equal(to24HourTime('12', '00', 'AM'), '00:00');
  assert.equal(to24HourTime('12', '30', 'PM'), '12:30');
  assert.equal(to24HourTime('7', '05', 'AM'), '07:05');
  assert.equal(to24HourTime('7', '45', 'PM'), '19:45');
  assert.equal(to24HourTime('13', '00', 'AM'), null);
});

test('habits reset each day and streaks only survive consecutive days', () => {
  const habits: HabitItem[] = [
    { id: 'a', title: 'Done yesterday', streak: 4, completedToday: true, lastCompletedDate: '2026-12-22', createdAt: '' },
    { id: 'b', title: 'Done today', streak: 2, completedToday: true, lastCompletedDate: '2026-12-23', createdAt: '' },
    { id: 'c', title: 'Missed a day', streak: 6, completedToday: true, lastCompletedDate: '2026-12-20', createdAt: '' },
    { id: 'd', title: 'Saved before dates', streak: 3, completedToday: true, createdAt: '' },
  ];

  const rolled = rolloverHabits(habits, '2026-12-23');
  assert.deepEqual(
    rolled.map((h) => [h.id, h.completedToday, h.streak]),
    [['a', false, 4], ['b', true, 2], ['c', false, 0], ['d', true, 3]],
  );
  assert.equal(rolloverHabits(rolled, '2026-12-23'), rolled, 'nothing to change the second time');

  const ticked = toggleHabitItem(rolled, 'a', '2026-12-23');
  assert.equal(ticked[0].streak, 5);
  assert.equal(ticked[0].lastCompletedDate, '2026-12-23');

  const unticked = toggleHabitItem(ticked, 'a', '2026-12-23');
  assert.equal(unticked[0].streak, 4);
  assert.equal(unticked[0].lastCompletedDate, '2026-12-22');
  assert.equal(rolloverHabits(unticked, '2026-12-23')[0].streak, 4);

  assert.equal(shiftDateKey('2026-03-01', -1), '2026-02-28');
  assert.equal(shiftDateKey('2026-12-31', 1), '2027-01-01');
});

test('analyzeSchedule keeps all-day events out of in-progress and next-up', () => {
  const events: CalendarEvent[] = [
    { id: 'ad', title: 'Holiday', startTime: '00:00', endTime: '23:59', category: 'personal', isAllDay: true },
    { id: 'm', title: 'Standup', startTime: '09:00', endTime: '09:30', category: 'meeting' },
  ];

  const analysis = analyzeSchedule(events, 8 * 60);
  assert.equal(analysis.currentEvent, null);
  assert.equal(analysis.nextUpEvent?.id, 'm');
  assert.equal(analysis.remainingCount, 1);
  assert.equal(analysis.events[0].id, 'ad');
  assert.equal(analysis.events[0].isNextUp, false);
});

test('buildLocalBriefing summarises schedule, tasks, habits and rain without AI', () => {
  const schedule = analyzeSchedule(
    [{ id: 'm', title: 'Standup', startTime: '09:00', endTime: '09:30', category: 'meeting' }],
    8 * 60,
  );
  const briefing = buildLocalBriefing({
    schedule,
    habits: [{ id: 'h', title: 'Water', streak: 0, completedToday: true, createdAt: '' }],
    tasks: [{ id: 't', title: 'Pay rent', status: 'needsAction', taskListId: 'l' }],
    weather: {
      tempC: 20,
      condition: 'Rain Showers',
      highC: 22,
      lowC: 15,
      windKmh: 5,
      location: 'Hyderabad',
      precipChancePct: 70,
    },
  });

  assert.equal(briefing.summaryLine, 'Next up is Standup at 9:00 AM.');
  assert.ok(briefing.highlights.includes('1 event left on your calendar today'));
  assert.ok(briefing.highlights.includes('1 open task, starting with "Pay rent"'));
  assert.ok(briefing.highlights.includes('1 of 1 daily habits done'));
  assert.ok(briefing.highlights.some((h) => h.includes('70% chance of rain')));

  const empty = buildLocalBriefing({ schedule: analyzeSchedule([], 0), habits: [], tasks: [], weather: null });
  assert.equal(empty.summaryLine, 'Nothing else on your calendar today.');
  assert.deepEqual(empty.highlights, []);
});

test('mapGoogleCalendarEvents formats times in the requested time zone', () => {
  const items = [
    {
      id: 'e1',
      summary: 'Standup',
      start: { dateTime: '2026-12-23T03:30:00Z' },
      end: { dateTime: '2026-12-23T04:00:00Z' },
    },
  ];

  const india = mapGoogleCalendarEvents(items, 'Asia/Kolkata')[0];
  assert.equal(india.startTime, '09:00');
  assert.equal(india.endTime, '09:30');
  assert.equal(india.dateKey, '2026-12-23');

  const newYork = mapGoogleCalendarEvents(items, 'America/New_York')[0];
  assert.equal(newYork.startTime, '22:30');
  assert.equal(newYork.dateKey, '2026-12-22');
});

