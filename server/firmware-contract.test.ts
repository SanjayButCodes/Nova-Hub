import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { BriefingWeather } from '../src/types/hub';
import type { RawGoogleCalendarEvent, RawGoogleTask } from '../src/types/google';
import { DeviceHub } from './device';
import type { FirmwareStore } from './firmware';
import type { Workspace } from './google';
import { emptyHubState } from './sanitize';
import { Store } from './store';

// The ESP32 firmware tests (firmware/nova/test) read this same file, so a change in what
// the server sends fails here until the file is regenerated:  UPDATE_FIXTURE=1 npm test
const FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../firmware/nova/test/fixtures/sync_response.json',
);

const EVENTS: RawGoogleCalendarEvent[] = [
  { id: 'e1', summary: 'Team sync', start: { dateTime: '2026-12-23T03:30:00Z' }, end: { dateTime: '2026-12-23T04:30:00Z' } },
  { id: 'e2', summary: 'Design review with a really long title that will not fit', start: { dateTime: '2026-12-23T05:30:00Z' }, end: { dateTime: '2026-12-23T06:30:00Z' } },
  { id: 'e3', summary: 'Holiday', start: { date: '2026-12-23' }, end: { date: '2026-12-24' } },
  { id: 'e4', summary: 'Evening class', start: { dateTime: '2026-12-23T13:00:00Z' }, end: { dateTime: '2026-12-23T14:30:00Z' } },
];

const TASKS: RawGoogleTask[] = [
  { id: 't1', title: 'Buy milk', status: 'needsAction' },
  { id: 't2', title: 'Send the invoice', status: 'needsAction' },
  { id: 't3', title: 'Book dentist', status: 'needsAction' },
  { id: 't4', title: 'Renew passport', status: 'needsAction' },
  { id: 't5', title: 'Already done', status: 'completed' },
];

const WEATHER: BriefingWeather = {
  tempC: 24,
  feelsLikeC: 26,
  condition: 'Partly Cloudy',
  highC: 29,
  lowC: 20,
  windKmh: 12,
  precipChancePct: 40,
  location: 'Kochi',
};

const workspace: Workspace = {
  isLinked: () => true,
  forget: () => {},
  listEvents: async () => EVENTS,
  listTaskLists: async () => [{ id: 'list-1', title: 'My Tasks' }],
  listTasks: async () => TASKS,
  createTask: async () => {
    throw new Error('not used');
  },
  setTaskStatus: async () => {
    throw new Error('not used');
  },
  deleteTask: async () => {},
};

test('the sync response still matches the file the ESP32 firmware is tested with', async () => {
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-23T04:00:00Z') });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-contract-'));
  try {
    const store = new Store(dir);
    const created = store.createUser({ id: 'u1', email: 'me@example.com', name: 'Me' });
    store.update(created.id, (u) => {
      const base = emptyHubState('Asia/Kolkata');
      u.state = {
        ...base,
        habits: [
          { id: 'h1', title: 'Drink water', streak: 2, completedToday: true, lastCompletedDate: '2026-12-23', createdAt: '' },
          { id: 'h2', title: 'Stretch', streak: 0, completedToday: false, createdAt: '' },
          { id: 'h3', title: 'Read 10 pages', streak: 4, completedToday: false, createdAt: '' },
        ],
        alarms: [
          { id: 'a1', time: '06:45', label: 'Wake up', enabled: true, tone: 'bell', rampSeconds: 20, lastTriggeredDate: null },
          { id: 'a2', time: '13:30', label: 'Stand up', enabled: false, tone: 'classic', rampSeconds: 0, lastTriggeredDate: null },
        ],
        pomodoro: { ...base.pomodoro, focusMinutes: 30, breakMinutes: 10 },
        esp32Config: { ...base.esp32Config, nightDimStart: '23:00', maxVolumePct: 70, defaultTone: 'bell' },
      };
    });

    // The server copies version, size and hash of the stored image into the command.
    const firmware = {
      info: () => ({
        available: true,
        version: '1.1',
        size: 1400000,
        sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        uploadedAt: '2026-12-23T04:00:00.000Z',
        notes: null,
      }),
    } as unknown as FirmwareStore;
    const hub = new DeviceHub(store, workspace, async () => WEATHER, firmware);
    const user = store.getUser('u1');
    assert.ok(user);

    const queue = (id: string, command: string, payload: Record<string, unknown>) =>
      hub.enqueueCommand(user, { id, timestamp: '2026-12-23T04:00:00.000Z', command, payload });

    queue('cmd-wifi', 'WIFI_CONNECT', { ssid: 'Home WiFi', password: 'secret pass' });
    queue('cmd-profiles', 'WIFI_PROFILES_SYNC', {
      networks: [
        { ssid: 'Home WiFi', password: 'secret pass' },
        { ssid: 'Phone', password: 'hotspot1' },
      ],
    });
    queue('cmd-start', 'POMODORO_START', { phase: 'focus', secondsRemaining: 1200, durationSeconds: 1800 });
    queue('cmd-hotspot', 'HOTSPOT_MODE', { enabled: true, ssid: 'Nova-Hub', password: '12345678', redirectUrl: 'http://192.168.4.1' });
    queue('cmd-bt', 'BLUETOOTH_MODE', { enabled: true });
    queue('cmd-ring', 'ALARM_TRIGGER', {
      alarmId: 'a1',
      label: 'Wake up',
      time: '06:45',
      tone: 'bell',
      rampSeconds: 20,
      maxVolumePct: 80,
      display: '*** WAKE UP! ***',
      test: true,
    });
    queue('cmd-dismiss', 'ALARM_DISMISS', { speakMorningBrief: true, voiceScript: 'Good morning.' });
    queue('cmd-lcd', 'LCD_MESSAGE', { top: 'HELLO NOVA', bottom: 'DINNER AT 7', seconds: 12 });
    queue('cmd-ota', 'FIRMWARE_UPDATE', {});
    const response = await hub.sync(user, { status: { wifiConnected: true }, ack: [], snapshotRev: -1 });
    const text = `${JSON.stringify(response, null, 2)}\n`;

    if (process.env.UPDATE_FIXTURE === '1') {
      fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
      fs.writeFileSync(FIXTURE, text);
    }
    assert.equal(
      text,
      fs.readFileSync(FIXTURE, 'utf8'),
      'The server output changed. Regenerate the file with UPDATE_FIXTURE=1 npm test, then run firmware/nova/test/run_tests.sh.',
    );
  } finally {
    mock.timers.reset();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
