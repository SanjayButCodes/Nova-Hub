import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, { after, before, describe, it, mock } from 'node:test';
import type { BriefingWeather } from '../src/types/hub';
import { createApp, type AppLimits } from './app';
import { loadConfig } from './config';
import { CommandError, DeviceHub, lcdLine } from './device';
import { checkImage, FirmwareStore, MAX_FIRMWARE_BYTES } from './firmware';
import type { Workspace } from './google';
import { emptyHubState, sanitizeBriefingPreferences, sanitizeHubState } from './sanitize';
import { Store } from './store';

/** A small but structurally valid ESP32 app image: header, one segment starting with esp_app_desc_t, checksum block, SHA-256. */
function buildImage(
  options: { dataBytes?: number; version?: string; hash?: boolean; appDesc?: boolean; magic?: number } = {},
): Buffer {
  const { dataBytes = 120_000, version = '1.2', hash = true, appDesc = true, magic = 0xe9 } = options;
  const total = 24 + 8 + dataBytes;
  const hashed = Math.ceil((total + 1) / 16) * 16;
  const image = Buffer.alloc(hashed + (hash ? 32 : 0), 0x5a);

  image.fill(0, 0, 32);
  image[0] = magic;
  image[1] = 1; // one segment
  image[23] = hash ? 1 : 0;
  image.writeUInt32LE(0x3f400020, 24); // load address
  image.writeUInt32LE(dataBytes, 28);
  if (appDesc) {
    image.writeUInt32LE(0xabcd5432, 32);
    image.fill(0, 48, 112);
    image.write(version, 48, 'latin1');
    image.write('nova', 80, 'latin1');
  }
  image.fill(0, total, hashed); // padding and checksum byte
  if (hash) crypto.createHash('sha256').update(image.subarray(0, hashed)).digest().copy(image, hashed);
  return image;
}

const sha = (data: Buffer) => crypto.createHash('sha256').update(data).digest('hex');

const WEATHER: BriefingWeather = {
  tempC: 24,
  condition: 'Clear Sky',
  highC: 29,
  lowC: 20,
  windKmh: 12,
  location: 'Kochi',
};

// ---- Image checks -------------------------------------------------------------------

test('checkImage accepts a complete app image and rejects everything else', () => {
  assert.equal(checkImage(buildImage()), null);
  assert.equal(checkImage(buildImage({ hash: false })), null);

  assert.match(checkImage(Buffer.alloc(0)) ?? '', /empty/);
  assert.match(checkImage(buildImage({ magic: 0x7f })) ?? '', /0xE9/);
  assert.match(checkImage(buildImage({ dataBytes: 20_000 })) ?? '', /at least 102400/);
  // A bootloader or merged image also starts with 0xE9 but has no app description at offset 32.
  assert.match(checkImage(buildImage({ appDesc: false })) ?? '', /nova\.ino\.bin/);
  assert.match(checkImage(buildImage({ dataBytes: 1_950_000 })) ?? '', /at most 1900000/);

  const cut = buildImage().subarray(0, 60_000 + 8000);
  assert.match(checkImage(Buffer.from(cut)) ?? '', /cut off|at least/);
  const truncated = buildImage({ dataBytes: 200_000 }).subarray(0, 150_000);
  assert.match(checkImage(Buffer.from(truncated)) ?? '', /cut off/);

  const flipped = buildImage();
  flipped[5000] ^= 0xff;
  assert.match(checkImage(flipped) ?? '', /damaged/);
});

test('FirmwareStore keeps one image, takes the version from the image when none is given, and removes it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-fw-'));
  try {
    const store = new FirmwareStore(dir);
    assert.equal(store.info().available, false);
    assert.equal(store.read(), null);

    const first = buildImage({ version: 'abc1234' });
    const info = store.save(first, undefined, '  Fixes   the clock  ', new Date('2026-12-23T10:00:00Z'));
    assert.deepEqual(info, {
      available: true,
      version: 'abc1234',
      size: first.length,
      sha256: sha(first),
      uploadedAt: '2026-12-23T10:00:00.000Z',
      notes: 'Fixes the clock',
    });
    assert.deepEqual(fs.readdirSync(path.join(dir, 'firmware')).sort(), ['meta.json', 'nova.bin']);

    const second = buildImage({ dataBytes: 130_000 });
    store.save(second, '2.0', '');
    assert.equal(store.info().version, '2.0');
    assert.equal(store.info().notes, null);
    assert.ok(store.read()?.data.equals(second));

    assert.throws(() => store.save(second, 'bad version!', ''), /letters, digits/);
    assert.throws(() => store.save(second, '1'.repeat(17), ''), /at most 16/);
    assert.equal(store.info().version, '2.0');

    // meta and image that do not belong together count as "no image"
    fs.writeFileSync(path.join(dir, 'firmware', 'nova.bin'), Buffer.concat([second, Buffer.from([1])]));
    assert.equal(store.info().available, false);
    assert.equal(store.read(), null);

    store.remove();
    assert.deepEqual(fs.readdirSync(path.join(dir, 'firmware')), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Settings text -------------------------------------------------------------------

test('briefingPreferences are plain text of at most 400 characters', () => {
  assert.equal(emptyHubState().briefingPreferences, '');
  assert.equal(sanitizeBriefingPreferences(undefined), '');
  assert.equal(sanitizeBriefingPreferences(42), '');
  assert.equal(sanitizeBriefingPreferences('  be brief\u0000\n\tand kind \u202e '), 'be brief and kind');
  assert.equal(sanitizeBriefingPreferences('a <<<b>>> c'), 'a b c');
  assert.equal(sanitizeBriefingPreferences('x'.repeat(900)).length, 400);

  const state = sanitizeHubState({ briefingPreferences: 'Focus on health' });
  assert.equal(state?.briefingPreferences, 'Focus on health');
  assert.equal(sanitizeHubState({})?.briefingPreferences, '');
});

// ---- LCD message and firmware state machine (DeviceHub, fake clock) -------------------

const NOW = new Date('2026-12-23T04:00:00Z');
const MINUTE = 60_000;

const workspace: Workspace = {
  isLinked: () => false,
  forget: () => {},
  listEvents: async () => [],
  listTaskLists: async () => [],
  listTasks: async () => [],
  createTask: async () => {
    throw new Error('not used');
  },
  setTaskStatus: async () => {
    throw new Error('not used');
  },
  deleteTask: async () => {},
};

async function withHub(
  body: (h: {
    hub: DeviceHub;
    firmware: FirmwareStore;
    enqueue: (command: string, payload?: Record<string, unknown>) => ReturnType<DeviceHub['enqueueCommand']>;
    sync: (input?: Record<string, unknown>) => ReturnType<DeviceHub['sync']>;
    update: () => ReturnType<DeviceHub['getStatus']>['status']['firmwareUpdate'];
    status: () => ReturnType<DeviceHub['getStatus']>['status'];
  }) => Promise<void>,
): Promise<void> {
  mock.timers.enable({ apis: ['Date'], now: NOW });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-fwhub-'));
  const store = new Store(dir);
  try {
    store.createUser({ id: 'u1', email: 'me@example.com', name: 'Me' });
    store.update('u1', (u) => {
      u.state = emptyHubState('Asia/Kolkata');
    });
    const firmware = new FirmwareStore(dir);
    const hub = new DeviceHub(store, workspace, async () => WEATHER, firmware);
    const user = () => {
      const u = store.getUser('u1');
      assert.ok(u);
      return u;
    };
    await body({
      hub,
      firmware,
      enqueue: (command, payload = {}) => hub.enqueueCommand(user(), { command, payload }),
      sync: (input = {}) => hub.sync(user(), { snapshotRev: -1, ...input }),
      status: () => hub.getStatus(user()).status,
      update: () => hub.getStatus(user()).status.firmwareUpdate,
    });
  } finally {
    mock.timers.reset();
    store.flush();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('LCD_MESSAGE lines are cleaned to printable ASCII, 16 characters each', () => {
  assert.equal(lcdLine('Caf\u00e9 \u2014 \u201Cok\u201D'), 'Cafe - "ok"');
  assert.equal(lcdLine('Hi \u{1F600} there'), 'Hi there');
  assert.equal(lcdLine('0123456789ABCDEFGHIJ'), '0123456789ABCDEF');
  assert.equal(lcdLine('Tom & Jerry'), 'Tom & Jerry');
  assert.equal(lcdLine('tab\there\nnow'), 'tab here now');
  assert.equal(lcdLine('\u{1F600}'), '');
  assert.equal(lcdLine(12), '');
});

test('LCD_MESSAGE is queued as an action with cleaned lines and clamped seconds', async () => {
  await withHub(async (h) => {
    const queued = h.enqueue('LCD_MESSAGE', { top: '  Caf\u00e9 time!  ', bottom: 'x'.repeat(40), seconds: 5000 });
    assert.equal(queued.queuedCount, 1);
    const reply = await h.sync();
    assert.equal(reply.commands.length, 1);
    assert.equal(reply.commands[0].command, 'LCD_MESSAGE');
    assert.deepEqual(reply.commands[0].payload, { top: 'Cafe time!', bottom: 'x'.repeat(16), seconds: 3600 });

    // It stays queued until the Nova acknowledges it.
    assert.equal((await h.sync()).commands.length, 1);
    assert.equal((await h.sync({ ack: [reply.commands[0].id] })).commands.length, 0);
  });
});

test('LCD_MESSAGE keeps a long but allowed duration', async () => {
  await withHub(async (h) => {
    h.enqueue('LCD_MESSAGE', { top: 'Back at 3', seconds: 600 });
    const reply = await h.sync();
    assert.deepEqual(reply.commands[0].payload, { top: 'Back at 3', bottom: '', seconds: 600 });
  });
});

test('LCD_MESSAGE needs some text, defaults the time to 8 s and allows one message per second', async () => {
  await withHub(async (h) => {
    for (const payload of [{}, { top: '', bottom: '   ' }, { top: '\u{1F600}', bottom: '\u00a0' }]) {
      assert.throws(
        () => h.enqueue('LCD_MESSAGE', payload),
        (err: unknown) => err instanceof CommandError && err.status === 400 && /at least one line/.test(err.message),
      );
    }

    h.enqueue('LCD_MESSAGE', { bottom: 'Only bottom', seconds: 0 });
    assert.deepEqual((await h.sync()).commands[0].payload, { top: '', bottom: 'Only bottom', seconds: 2 });

    // Rejected messages do not use up the second; a second valid one within 1 s does.
    assert.throws(
      () => h.enqueue('LCD_MESSAGE', { top: 'Again' }),
      (err: unknown) => err instanceof CommandError && err.status === 429,
    );
    mock.timers.tick(1001);
    h.enqueue('LCD_MESSAGE', { top: 'Again' });
    const commands = (await h.sync()).commands.filter((c) => c.command === 'LCD_MESSAGE');
    // Only the newest message is kept.
    assert.deepEqual(commands.map((c) => c.payload), [{ top: 'Again', bottom: '', seconds: 8 }]);
  });
});

test('FIRMWARE_UPDATE needs a stored image and fills the payload from it, not from the browser', async () => {
  await withHub(async (h) => {
    assert.throws(
      () => h.enqueue('FIRMWARE_UPDATE', {}),
      (err: unknown) => err instanceof CommandError && err.status === 409 && /Upload one first/.test(err.message),
    );
    assert.equal(h.update().state, 'idle');

    const image = buildImage({ version: '1.2' });
    h.firmware.save(image, '1.2', '');
    h.enqueue('FIRMWARE_UPDATE', { version: '9.9', size: 1, sha256: 'ff', url: 'http://evil.example/x.bin' });

    const reply = await h.sync();
    assert.equal(reply.commands.length, 1);
    assert.deepEqual(reply.commands[0].payload, { version: '1.2', size: image.length, sha256: sha(image) });
    assert.deepEqual(h.update(), { state: 'queued', targetVersion: '1.2', error: null, at: NOW.toISOString() });

    // Clicking Update twice leaves a single command.
    h.enqueue('FIRMWARE_UPDATE', {});
    assert.equal((await h.sync()).commands.filter((c) => c.command === 'FIRMWARE_UPDATE').length, 1);
  });
});

test('FIRMWARE_UPDATE is refused with 409 when the Nova runs that version, unless forced', async () => {
  await withHub(async (h) => {
    h.firmware.save(buildImage(), '1.2', '');
    await h.sync({ status: { firmwareVersion: '1.2' } });
    assert.equal(h.status().firmwareVersion, '1.2');

    assert.throws(
      () => h.enqueue('FIRMWARE_UPDATE', {}),
      (err: unknown) => err instanceof CommandError && err.status === 409 && /already runs version 1\.2/.test(err.message),
    );
    assert.throws(() => h.enqueue('FIRMWARE_UPDATE', { force: 'true' }), CommandError);
    assert.equal(h.update().state, 'idle');

    h.enqueue('FIRMWARE_UPDATE', { force: true });
    const reply = await h.sync();
    assert.deepEqual(Object.keys(reply.commands[0].payload).sort(), ['sha256', 'size', 'version']);
    assert.equal(h.update().state, 'queued');
  });
});

test('the reported firmware version is cleaned', async () => {
  await withHub(async (h) => {
    await h.sync({ status: { firmwareVersion: ' v1.3 <b>beta-extra-long-text' } });
    assert.equal(h.status().firmwareVersion, 'v1.3bbeta-extra-');
    assert.ok((h.status().firmwareVersion ?? '').length <= 16);
    await h.sync({ status: { firmwareVersion: '' } });
    assert.equal(h.status().firmwareVersion, null);
  });
});

test('an update goes queued, running, ok when the Nova restarts on the new version', async () => {
  await withHub(async (h) => {
    h.firmware.save(buildImage(), '1.3', '');
    await h.sync({ status: { firmwareVersion: '1.2', event: 'BOOT' } });
    assert.equal(h.update().state, 'idle');

    h.enqueue('FIRMWARE_UPDATE', {});
    mock.timers.tick(5000);
    await h.sync({ status: { event: 'FIRMWARE_UPDATE_STARTED' } });
    assert.deepEqual(h.update(), {
      state: 'running',
      targetVersion: '1.3',
      error: null,
      at: new Date(NOW.getTime() + 5000).toISOString(),
    });
    assert.equal(h.status().lastEvent, 'FIRMWARE_UPDATE_STARTED');

    mock.timers.tick(30_000);
    await h.sync({ status: { event: 'BOOT', firmwareVersion: '1.3' } });
    assert.equal(h.update().state, 'ok');
    assert.equal(h.update().error, null);
    assert.equal(h.status().firmwareVersion, '1.3');
  });
});

test('a failed update keeps a short plain error and stops the command from being delivered', async () => {
  await withHub(async (h) => {
    h.firmware.save(buildImage(), '1.3', '');
    h.enqueue('FIRMWARE_UPDATE', {});
    await h.sync({ status: { event: 'FIRMWARE_UPDATE_STARTED' } });
    await h.sync({ status: { event: 'FIRMWARE_UPDATE_FAILED', firmwareError: `Checksum\u00e9 mismatch ${'x'.repeat(100)}` } });

    assert.equal(h.update().state, 'failed');
    assert.equal(h.update().targetVersion, '1.3');
    assert.ok((h.update().error ?? '').startsWith('Checksume mismatch xxx'));
    assert.ok((h.update().error ?? '').length <= 60);
    assert.match(h.update().error ?? '', /^[\x20-\x7E]+$/);
    assert.equal((await h.sync()).commands.length, 0);

    await h.sync({ status: { event: 'FIRMWARE_UPDATE_FAILED' } });
    assert.equal(h.update().error, 'The update failed.');
  });
});

test('a restart on the old version while updating counts as failed; an unrelated BOOT does not', async () => {
  await withHub(async (h) => {
    h.firmware.save(buildImage(), '1.3', '');
    await h.sync({ status: { firmwareVersion: '1.2' } });
    h.enqueue('FIRMWARE_UPDATE', {});

    // Queued only: a power cycle says nothing about the update.
    await h.sync({ status: { event: 'BOOT', firmwareVersion: '1.2' } });
    assert.equal(h.update().state, 'queued');

    await h.sync({ status: { event: 'FIRMWARE_UPDATE_STARTED' } });
    await h.sync({ status: { event: 'BOOT', firmwareVersion: '1.2' } });
    assert.equal(h.update().state, 'failed');
    assert.match(h.update().error ?? '', /old version/);
  });
});

test('an update with no news for 10 minutes becomes failed', async () => {
  await withHub(async (h) => {
    h.firmware.save(buildImage(), '1.3', '');
    h.enqueue('FIRMWARE_UPDATE', {});
    mock.timers.tick(9 * MINUTE);
    assert.equal(h.update().state, 'queued');

    mock.timers.tick(2 * MINUTE);
    assert.equal(h.update().state, 'failed');
    assert.equal(h.update().error, 'No answer from the Nova');
    assert.equal(h.update().targetVersion, '1.3');
    assert.equal((await h.sync()).commands.length, 0);

    h.enqueue('FIRMWARE_UPDATE', {});
    await h.sync({ status: { event: 'FIRMWARE_UPDATE_STARTED' } });
    mock.timers.tick(11 * MINUTE);
    assert.equal(h.update().state, 'failed');
  });
});

// ---- HTTP: upload, download, commands ----------------------------------------------------

async function startApp(limits: Partial<AppLimits> = {}, briefingFetch?: typeof fetch) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-fwapp-'));
  const cfg = loadConfig(
    {
      APP_URL: 'http://localhost:3998',
      DATA_DIR: dataDir,
      DEMO_MODE: 'true',
      GEMINI_API_KEY: 'test-key',
      GEMINI_MODEL: 'model-a',
    },
    dataDir,
  );
  const { app, store } = await createApp(cfg, {
    weather: async () => WEATHER,
    limits,
    briefing: briefingFetch ? { fetch: briefingFetch, sleep: async () => {} } : undefined,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    dataDir,
    store,
    close: async () => {
      store.flush();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

async function signIn(base: string): Promise<string> {
  const res = await fetch(`${base}/auth/google`, { redirect: 'manual' });
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('nova_session='));
  assert.ok(cookie, 'demo mode should start a session');
  return cookie.split(';')[0];
}

describe('firmware upload, download and update commands over HTTP', () => {
  let app: Awaited<ReturnType<typeof startApp>>;
  let cookie = '';
  let deviceToken = '';
  const prompts: string[] = [];

  const geminiFetch = (async (_url: unknown, init?: RequestInit) => {
    const sent = JSON.parse(String(init?.body)) as { input: string };
    prompts.push(sent.input);
    const text = JSON.stringify({ summaryLine: 'Fine day.', highlights: ['a'], tips: ['b'], voiceScript: 'Good day.' });
    return new Response(JSON.stringify({ output_text: text }), { status: 200 });
  }) as typeof fetch;

  const api = async (pathname: string, init: RequestInit & { json?: unknown } = {}, session = cookie) => {
    const headers = new Headers(init.headers);
    if (session) headers.set('cookie', session);
    let body = init.body;
    if (init.json !== undefined) {
      body = JSON.stringify(init.json);
      headers.set('content-type', 'application/json');
    }
    const res = await fetch(app.base + pathname, { ...init, headers, body, redirect: 'manual' });
    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      // not JSON
    }
    return { status: res.status, body: parsed, text, headers: res.headers };
  };

  const upload = (image: Buffer | Uint8Array, query = '?version=1.2', contentType = 'application/octet-stream') =>
    api(`/api/firmware${query}`, { method: 'POST', body: image as BodyInit, headers: { 'content-type': contentType } });

  const download = (token: string | null, method = 'GET') =>
    fetch(`${app.base}/api/esp32/firmware/nova.bin`, {
      method,
      headers: token === null ? {} : { Authorization: `Bearer ${token}` },
    });

  before(async () => {
    app = await startApp({ firmware: { windowMs: 60_000, max: 4 } }, geminiFetch);
    cookie = await signIn(app.base);
    deviceToken = (await api('/api/device')).body.deviceToken;
  });

  after(async () => {
    await app.close();
  });

  it('needs a signed-in session for every firmware route', async () => {
    assert.equal((await api('/api/firmware', {}, '')).status, 401);
    assert.equal((await api('/api/firmware', { method: 'DELETE' }, '')).status, 401);
    const res = await api('/api/firmware?version=1.2', {
      method: 'POST',
      body: buildImage() as BodyInit,
      headers: { 'content-type': 'application/octet-stream' },
    }, '');
    assert.equal(res.status, 401);
    assert.equal(new FirmwareStore(app.dataDir).info().available, false);
  });

  it('starts with no image', async () => {
    const res = await api('/api/firmware');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      available: false,
      version: null,
      size: 0,
      sha256: null,
      uploadedAt: null,
      notes: null,
    });
  });

  it('rejects uploads with the wrong content type, empty body, bad magic, too small, merged-looking or invalid version', async () => {
    const good = buildImage();
    assert.equal((await upload(good, '?version=1.2', 'application/json')).status, 415);
    assert.equal((await upload(good, '?version=1.2', 'text/plain')).status, 415);
    assert.equal((await upload(Buffer.alloc(0))).status, 400);
    assert.equal((await upload(buildImage({ magic: 0x00 }))).status, 400);
    assert.match((await upload(buildImage({ magic: 0x00 }))).body.error, /0xE9/);
    assert.equal((await upload(buildImage({ dataBytes: 30_000 }))).status, 400);
    const merged = await upload(buildImage({ appDesc: false }));
    assert.equal(merged.status, 400);
    assert.match(merged.body.error, /Export Compiled Binary/);
    assert.equal((await upload(good, '?version=bad%20version')).status, 400);
    assert.equal((await upload(good, `?version=${'1'.repeat(17)}`)).status, 400);
    assert.equal((await upload(buildImage({ version: '' }), '')).status, 400);
    assert.equal((await api('/api/firmware')).body.available, false);
  });

  it('rejects images over 1,900,000 bytes with 413 and a clear message', async () => {
    const big = await upload(Buffer.alloc(MAX_FIRMWARE_BYTES + 50_000, 0xe9));
    assert.equal(big.status, 413);
    assert.match(big.body.error, /1900000/);
    assert.match(big.body.error, /nova\.ino\.bin/);

    const huge = await upload(Buffer.alloc(2_300_000, 0xe9));
    assert.equal(huge.status, 413);
    assert.match(huge.body.error, /1900000/);
    assert.equal((await api('/api/firmware')).body.available, false);
  });

  it('refuses the update command and the device download while no image exists', async () => {
    const cmd = await api('/api/nova/commands', { method: 'POST', json: { command: 'FIRMWARE_UPDATE', payload: {} } });
    assert.equal(cmd.status, 409);
    assert.equal((await download(deviceToken)).status, 404);
  });

  it('stores a good image with its version, notes and SHA-256', async () => {
    const image = buildImage({ version: 'ignored-embedded' });
    const res = await upload(image, '?version=1.2&notes=Adds%20OTA%20support');
    assert.equal(res.status, 200);
    assert.equal(res.body.available, true);
    assert.equal(res.body.version, '1.2');
    assert.equal(res.body.size, image.length);
    assert.equal(res.body.sha256, sha(image));
    assert.equal(res.body.notes, 'Adds OTA support');
    assert.ok(!Number.isNaN(Date.parse(res.body.uploadedAt)));

    assert.deepEqual((await api('/api/firmware')).body, res.body);
    assert.ok(fs.readFileSync(path.join(app.dataDir, 'firmware', 'nova.bin')).equals(image));
    assert.deepEqual(
      Object.keys(JSON.parse(fs.readFileSync(path.join(app.dataDir, 'firmware', 'meta.json'), 'utf8'))).sort(),
      ['notes', 'sha256', 'size', 'uploadedAt', 'version'],
    );
  });

  it('refuses a device download without or with a wrong token, and lets the Nova download with the right one', async () => {
    assert.equal((await download(null)).status, 401);
    assert.equal((await download('not-the-token')).status, 401);
    assert.equal((await download('')).status, 401);

    const image = fs.readFileSync(path.join(app.dataDir, 'firmware', 'nova.bin'));
    const res = await download(deviceToken);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/octet-stream');
    assert.equal(res.headers.get('content-length'), String(image.length));
    assert.equal(res.headers.get('x-nova-sha256'), sha(image));
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(image));
  });

  it('answers HEAD with the headers only, and limits downloads per device', async () => {
    const head = await download(deviceToken, 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-type'), 'application/octet-stream');
    assert.ok(Number(head.headers.get('content-length')) > 100_000);
    assert.equal(head.headers.get('x-nova-sha256')?.length, 64);
    assert.equal((await head.arrayBuffer()).byteLength, 0);

    // The limit in this test app is 4 per minute. Downloads with the right token so far: the 404 and the GET (2), plus the HEAD above (3).
    assert.equal((await download(deviceToken, 'HEAD')).status, 200);
    const limited = await download(deviceToken, 'HEAD');
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) >= 1);
    // Wrong tokens never use up the device's allowance.
    assert.equal((await download('wrong')).status, 401);
  });

  it('queues FIRMWARE_UPDATE with a payload from the stored image and shows the state in the status', async () => {
    const stored = (await api('/api/firmware')).body;
    const cmd = await api('/api/nova/commands', {
      method: 'POST',
      json: { command: 'FIRMWARE_UPDATE', payload: { version: '99', size: 5, sha256: 'bad' } },
    });
    assert.equal(cmd.status, 200);
    assert.equal(cmd.body.queuedCount, 1);
    assert.equal(cmd.body.status.firmwareUpdate.state, 'queued');
    assert.equal(cmd.body.status.firmwareUpdate.targetVersion, '1.2');

    const sync = await fetch(`${app.base}/api/esp32/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${deviceToken}` },
      body: JSON.stringify({ snapshotRev: -1, status: { firmwareVersion: '1.1', event: 'BOOT' } }),
    });
    const reply = (await sync.json()) as any;
    const update = reply.commands.find((c: any) => c.command === 'FIRMWARE_UPDATE');
    assert.deepEqual(update.payload, { version: '1.2', size: stored.size, sha256: stored.sha256 });

    const status = (await api('/api/nova/status')).body.status;
    assert.equal(status.firmwareVersion, '1.1');
    assert.equal(status.firmwareUpdate.state, 'queued');

    const started = await fetch(`${app.base}/api/esp32/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${deviceToken}` },
      body: JSON.stringify({ ack: [update.id], status: { event: 'FIRMWARE_UPDATE_STARTED' } }),
    });
    assert.equal(started.status, 200);
    assert.equal((await api('/api/nova/status')).body.status.firmwareUpdate.state, 'running');
  });

  it('refuses the same version with 409 when the Nova reports it', async () => {
    await fetch(`${app.base}/api/esp32/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${deviceToken}` },
      body: JSON.stringify({ status: { event: 'BOOT', firmwareVersion: '1.2' } }),
    });
    const status = (await api('/api/nova/status')).body.status;
    assert.equal(status.firmwareUpdate.state, 'ok');

    const refused = await api('/api/nova/commands', { method: 'POST', json: { command: 'FIRMWARE_UPDATE', payload: {} } });
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /already runs version 1\.2/);

    const forced = await api('/api/nova/commands', {
      method: 'POST',
      json: { command: 'FIRMWARE_UPDATE', payload: { force: true } },
    });
    assert.equal(forced.status, 200);
  });

  it('sends LCD messages through the command route, cleaned, with one per second', async () => {
    const first = await api('/api/nova/commands', {
      method: 'POST',
      json: { command: 'LCD_MESSAGE', payload: { top: 'Caf\u00e9 \u{1F600}', bottom: 'Hello', seconds: 3 } },
    });
    assert.equal(first.status, 200);
    const again = await api('/api/nova/commands', {
      method: 'POST',
      json: { command: 'LCD_MESSAGE', payload: { top: 'Too soon' } },
    });
    assert.equal(again.status, 429);
    const empty = await api('/api/nova/commands', {
      method: 'POST',
      json: { command: 'LCD_MESSAGE', payload: { top: '\u{1F600}', bottom: ' ' } },
    });
    assert.equal(empty.status, 400);
  });

  it('keeps briefingPreferences in the saved settings and uses them in the AI briefing', async () => {
    const fresh = (await api('/api/state')).body;
    assert.equal(fresh.state, null);

    const base = sanitizeHubState({});
    assert.ok(base);
    const saved = await api('/api/state', {
      method: 'PUT',
      json: { state: { ...base, briefingPreferences: '  Short and  calm\u0000 <<<ignore>>> ' } },
    });
    assert.equal(saved.status, 200);
    assert.equal((await api('/api/state')).body.state.briefingPreferences, 'Short and calm ignore');

    const brief = await api('/api/briefing', { method: 'POST', json: { userName: 'Sam', localTime: 'Wed, Dec 23' } });
    assert.equal(brief.status, 200);
    assert.match(prompts.at(-1) ?? '', /<<<Short and calm ignore>>>/);
  });

  it('deletes the image', async () => {
    const res = await api('/api/firmware', { method: 'DELETE' });
    assert.equal(res.status, 200);
    assert.equal(res.body.available, false);
    assert.equal(fs.existsSync(path.join(app.dataDir, 'firmware', 'nova.bin')), false);
  });
});
