import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { BriefingWeather } from '../src/types/hub';
import { signSession, verifySession } from './auth';
import {
  emptyHubState,
  sanitizeAlarms,
  sanitizeEsp32Config,
  sanitizeHubState,
  sanitizeTimezone,
} from './sanitize';
import { buildSnapshot, dayBounds } from './snapshot';
import { Store } from './store';
import { toAscii, truncateAscii } from './util';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'nova-unit-'));
}

test('session cookies verify, expire and cannot be forged', () => {
  const secret = Buffer.from('a'.repeat(64), 'hex');
  const token = signSession(secret, 'user-1', 1_000_000);

  assert.equal(verifySession(secret, token, 1_000_000), 'user-1');
  assert.equal(verifySession(secret, token, 1_000_000 + 31 * 86_400_000), null);
  assert.equal(verifySession(Buffer.from('b'.repeat(64), 'hex'), token, 1_000_000), null);

  const [payload, mac] = token.split('.');
  const forgedPayload = Buffer.from(JSON.stringify({ u: 'admin', e: 9_999_999_999 })).toString('base64url');
  assert.equal(verifySession(secret, `${forgedPayload}.${mac}`, 1_000_000), null);
  assert.equal(verifySession(secret, `${payload}.AAAA`, 1_000_000), null);
  assert.equal(verifySession(secret, `${token}.extra`, 1_000_000), null);
  assert.equal(verifySession(secret, 'garbage', 1_000_000), null);
  assert.equal(verifySession(secret, '', 1_000_000), null);
});

test('the store keeps users on disk with private permissions and finds them by device token', () => {
  const dir = tempDir();
  try {
    const store = new Store(dir);
    const user = store.createUser({ id: 'u1', email: 'me@example.com', name: 'Me' });
    store.update('u1', (u) => {
      u.googleRefreshToken = 'refresh-token';
    });
    store.flush();

    const file = path.join(dir, 'users', 'u1.json');
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);

    const reloaded = new Store(dir);
    assert.equal(reloaded.getUser('u1')?.googleRefreshToken, 'refresh-token');
    assert.equal(reloaded.findByDeviceToken(user.deviceToken)?.id, 'u1');
    assert.equal(reloaded.findByDeviceToken('wrong'), undefined);

    const oldToken = user.deviceToken;
    const newToken = reloaded.rotateDeviceToken('u1');
    assert.notEqual(newToken, oldToken);
    assert.equal(reloaded.findByDeviceToken(oldToken), undefined);
    assert.equal(reloaded.findByDeviceToken(newToken)?.id, 'u1');

    reloaded.flush();
    assert.equal(new Store(dir).findByDeviceToken(newToken)?.id, 'u1');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the store refuses unsafe user ids and skips broken files', () => {
  const dir = tempDir();
  try {
    const store = new Store(dir);
    assert.throws(() => store.createUser({ id: '../evil', email: 'a@b.c', name: 'x' }));
    fs.writeFileSync(path.join(dir, 'users', 'broken.json'), '{not json');
    assert.equal(new Store(dir).listUsers().length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('dayBounds finds midnight in the user time zone, including clock-change days', () => {
  const india = dayBounds(new Date('2026-12-23T20:00:00Z'), 'Asia/Kolkata');
  assert.equal(india.dateKey, '2026-12-24');
  assert.equal(india.start.toISOString(), '2026-12-23T18:30:00.000Z');
  assert.equal(india.end.toISOString(), '2026-12-24T18:30:00.000Z');

  const utc = dayBounds(new Date('2026-12-23T12:00:00Z'), 'UTC');
  assert.equal(utc.start.toISOString(), '2026-12-23T00:00:00.000Z');

  // US clocks jump forward on 8 March 2026, so that day is only 23 hours long.
  const springForward = dayBounds(new Date('2026-03-08T15:00:00Z'), 'America/New_York');
  assert.equal(springForward.start.toISOString(), '2026-03-08T05:00:00.000Z');
  assert.equal(springForward.end.toISOString(), '2026-03-09T04:00:00.000Z');
});

test('buildSnapshot makes compact ASCII data for the ESP32', () => {
  const weather: BriefingWeather = {
    tempC: 21,
    feelsLikeC: 20,
    condition: 'Clear Sky',
    highC: 25,
    lowC: 15,
    windKmh: 8,
    precipChancePct: 10,
    location: 'Testville',
  };
  const state = {
    ...emptyHubState('Asia/Kolkata'),
    habits: [
      { id: 'h1', title: 'Water', streak: 1, completedToday: true, createdAt: '' },
      { id: 'h2', title: 'Stretch \u{1F9D8} and breathe', streak: 0, completedToday: false, createdAt: '' },
    ],
    alarms: [
      { id: 'a1', time: '07:00', label: 'Wake', enabled: true, tone: 'chime' as const, rampSeconds: 20, lastTriggeredDate: '2026-12-22' },
    ],
  };

  const snapshot = buildSnapshot({
    now: new Date('2026-12-23T04:00:00Z'), // 09:30 in India
    state,
    googleLinked: true,
    events: [
      { id: 'e1', summary: 'Standup', start: { dateTime: '2026-12-23T03:30:00Z' }, end: { dateTime: '2026-12-23T03:45:00Z' } },
      {
        id: 'e2',
        summary: 'Design review with a really long title that will not fit on a display',
        start: { dateTime: '2026-12-23T04:30:00Z' },
        end: { dateTime: '2026-12-23T05:30:00Z' },
      },
      { id: 'e3', summary: 'Holiday', start: { date: '2026-12-23' }, end: { date: '2026-12-24' } },
    ],
    tasks: [
      { id: 't1', title: 'One', status: 'needsAction' },
      { id: 't2', title: 'Two', status: 'needsAction' },
      { id: 't3', title: 'Three', status: 'needsAction' },
      { id: 't4', title: 'Four', status: 'needsAction' },
      { id: 't5', title: 'Done', status: 'completed' },
    ],
    weather,
    briefing: null,
  });

  assert.equal(snapshot.dateKey, '2026-12-23');
  assert.equal(snapshot.utcOffsetMinutes, 330);
  assert.deepEqual(
    snapshot.events.map((e) => e.start),
    ['00:00', '10:00'],
    'the finished stand-up is left out and the all-day event comes first',
  );
  assert.equal(snapshot.events[0].allDay, true);
  assert.ok(snapshot.events[1].title.length <= 40 && snapshot.events[1].title.endsWith('...'));
  assert.deepEqual(snapshot.tasks, { open: 4, top: ['One', 'Two', 'Three'] });
  assert.deepEqual(snapshot.habits, { done: 1, total: 2, todo: ['Stretch and breathe'] });
  assert.equal(snapshot.weather?.rainPct, 10);
  assert.equal('lastTriggeredDate' in snapshot.alarms[0], false);
  assert.match(snapshot.briefing, /^[\x20-\x7E]+$/);
  assert.match(snapshot.briefing, /Up next is Design review/);
  assert.ok(!snapshot.briefing.includes('Holiday'));
});

test('buildSnapshot reports the UTC offset in force at that moment', () => {
  const offsetAt = (timezone: string, iso: string): number =>
    buildSnapshot({
      now: new Date(iso),
      state: emptyHubState(timezone),
      googleLinked: false,
      events: [],
      tasks: [],
      weather: null,
      briefing: null,
    }).utcOffsetMinutes;

  assert.equal(offsetAt('America/New_York', '2026-01-15T12:00:00Z'), -300);
  assert.equal(offsetAt('America/New_York', '2026-07-15T12:00:00Z'), -240);
  assert.equal(offsetAt('Asia/Kolkata', '2026-07-15T12:00:00Z'), 330);
  assert.equal(offsetAt('UTC', '2026-07-15T12:00:00Z'), 0);
});

test('buildSnapshot clears yesterday\u2019s habit ticks', () => {
  const state = {
    ...emptyHubState('Asia/Kolkata'),
    habits: [
      { id: 'h1', title: 'Water', streak: 3, completedToday: true, lastCompletedDate: '2026-12-22', createdAt: '' },
    ],
  };
  const snapshot = buildSnapshot({
    now: new Date('2026-12-23T04:00:00Z'),
    state,
    googleLinked: false,
    events: [],
    tasks: [],
    weather: null,
    briefing: null,
  });
  assert.deepEqual(snapshot.habits, { done: 0, total: 1, todo: ['Water'] });
});

test('buildSnapshot works when Google is not connected and nothing is known yet', () => {
  const snapshot = buildSnapshot({
    now: new Date('2026-12-23T04:00:00Z'),
    state: emptyHubState(),
    googleLinked: false,
    events: [],
    tasks: [],
    weather: null,
    briefing: null,
  });
  assert.equal(snapshot.googleLinked, false);
  assert.deepEqual(snapshot.events, []);
  assert.equal(snapshot.weather, null);
  assert.ok(snapshot.briefing.length > 0);
});

test('saved settings are cleaned before they are stored', () => {
  assert.equal(sanitizeHubState(null), null);
  assert.equal(sanitizeHubState([]), null);

  const clean = sanitizeHubState({
    pomodoro: { focusMinutes: 9999, breakMinutes: -4, secondsRemaining: 'x' },
    esp32Config: { timezoneOffsetMinutes: 99999, nightDimStart: '25:99', defaultTone: 'laser' },
    hotspotMeta: { ssid: 'S'.repeat(100), redirectUrl: 'ftp://nope' },
    timezone: 'Mars/Base',
    wifiNetworksMeta: [{ ssid: 'Home', password: 'secret' }, { ssid: '' }],
  });

  assert.ok(clean);
  assert.equal(clean.pomodoro.focusMinutes, 90);
  assert.equal(clean.pomodoro.breakMinutes, 1);
  assert.equal(clean.esp32Config.timezoneOffsetMinutes, 840);
  assert.equal(clean.esp32Config.nightDimStart, '22:00');
  assert.equal(clean.esp32Config.defaultTone, 'chime');
  assert.equal(clean.hotspotMeta.ssid.length, 32);
  assert.equal(clean.hotspotMeta.redirectUrl, '');
  assert.equal(clean.hotspotMeta.redirectMode, 'default');
  assert.equal(clean.timezone, 'UTC');
  assert.deepEqual(clean.wifiNetworksMeta.map((w) => [w.ssid, w.password]), [['Home', '']]);
});

test('alarm clean-up keeps the last triggered day and caps the list', () => {
  const previous = sanitizeAlarms([{ id: 'a1', time: '07:00', lastTriggeredDate: '2026-12-22' }]);
  const next = sanitizeAlarms([{ id: 'a1', time: '08:15', label: 'x'.repeat(80) }], previous);
  assert.equal(next[0].lastTriggeredDate, '2026-12-22');
  assert.equal(next[0].label.length, 32);

  const many = Array.from({ length: 50 }, (_, i) => ({ id: `a${i}`, time: '07:00' }));
  assert.equal(sanitizeAlarms(many).length, 20);
  assert.equal(sanitizeAlarms([{ id: 'bad', time: '7:5' }])[0].time, '07:00');
});

test('time zones are validated and text is made safe for a plain LCD', () => {
  assert.equal(sanitizeTimezone('Asia/Kolkata'), 'Asia/Kolkata');
  assert.equal(sanitizeTimezone('Not/AZone'), 'UTC');
  assert.equal(sanitizeTimezone(42), 'UTC');

  assert.equal(toAscii('Caf\u00e9 \u2615 & Tea'), 'Cafe and Tea');
  assert.equal(truncateAscii('Hello wonderful world', 10), 'Hello w...');
  assert.equal(truncateAscii('Short', 10), 'Short');
});

test('sound settings default to on and are clamped', () => {
  const defaults = sanitizeEsp32Config({});
  assert.equal(defaults.soundEnabled, true);
  assert.equal(defaults.soundClicks, true);
  assert.equal(defaults.soundTimer, true);
  assert.equal(defaults.reminderLeadMinutes, 5);
  assert.equal(defaults.soundVolumePct, 40);
  assert.equal(defaults.focusVolumePct, 30);

  const muted = sanitizeEsp32Config({ soundEnabled: false, soundFocus: 'yes', reminderLeadMinutes: 99, soundVolumePct: 1, focusVolumePct: 500 });
  assert.equal(muted.soundEnabled, false);
  assert.equal(muted.soundFocus, true);
  assert.equal(sanitizeEsp32Config({ soundTimer: 'no' }).soundTimer, true);
  assert.equal(sanitizeEsp32Config({ soundTimer: false }).soundTimer, false);
  assert.equal(muted.reminderLeadMinutes, 30);
  assert.equal(muted.soundVolumePct, 10);
  assert.equal(muted.focusVolumePct, 100);
});
