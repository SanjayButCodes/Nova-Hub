import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp, DEFAULT_LIMITS, type AppOptions } from './app';
import { loadSecret, signSession, verifySession } from './auth';
import { loadConfig } from './config';
import { createShutdown } from './lifecycle';
import { RateLimiter } from './ratelimit';

async function start(env: Record<string, string> = {}, options: AppOptions = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-host-'));
  const cfg = loadConfig({ DEMO_MODE: 'true', APP_URL: 'http://localhost:3999', DATA_DIR: dataDir, ...env }, dataDir);
  const { app, store } = await createApp(cfg, { weather: async () => ({ tempC: 20, condition: 'Clear', highC: 22, lowC: 12, windKmh: 5, location: 'Here' }), ...options });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const get = (p: string, headers: Record<string, string> = {}) => fetch(base + p, { redirect: 'manual', headers });
  const signIn = async () => {
    const res = await get('/auth/google');
    const [pair] = (res.headers.getSetCookie()[0] ?? '').split(';');
    return pair;
  };
  return {
    base,
    cfg,
    dataDir,
    get,
    signIn,
    close: async () => {
      store.flush();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

type Started = Awaited<ReturnType<typeof start>>;

async function withApp(
  env: Record<string, string>,
  options: AppOptions,
  body: (app: Started) => Promise<void>,
): Promise<void> {
  const app = await start(env, options);
  try {
    await body(app);
  } finally {
    await app.close();
  }
}

async function deviceToken(app: Started): Promise<string> {
  const cookie = await app.signIn();
  const info = (await (await app.get('/api/device', { cookie })).json()) as { deviceToken: string };
  return info.deviceToken;
}

const sync = (app: Started, token: string, ip?: string, body: unknown = {}) =>
  fetch(`${app.base}/api/esp32/sync`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(ip ? { 'X-Forwarded-For': ip } : {}),
    },
    body: JSON.stringify(body),
  });

// ---- health -----------------------------------------------------------------------------------------------------

test('GET /healthz answers without a login and shows nothing private', async () => {
  await withApp({}, {}, async (app) => {
    const res = await app.get('/healthz');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.getSetCookie().length, 0);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.status, 'ok');
    assert.deepEqual(Object.keys(body).sort(), ['status', 'uptimeSeconds']);
    assert.equal((await fetch(`${app.base}/healthz`, { method: 'HEAD' })).status, 200);
  });
});

test('/healthz is not blocked by the rate limits and stays out of the log', async () => {
  const lines: string[] = [];
  await withApp({}, { requestLog: (l) => lines.push(l), limits: { api: { windowMs: 60_000, max: 1 } } }, async (app) => {
    for (let i = 0; i < 5; i++) assert.equal((await app.get('/healthz')).status, 200);
    assert.deepEqual(lines, []);
  });
});

// ---- security headers and cookies -------------------------------------------------------------------------------

test('production over https sends the full set of security headers', async () => {
  await withApp({ NODE_ENV: 'production', APP_URL: 'https://nova.example.com' }, {}, async (app) => {
    const res = await app.get('/api/auth/me');
    const csp = res.headers.get('content-security-policy') ?? '';
    for (const part of ["default-src 'self'", "script-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", 'https://fonts.googleapis.com', 'https://fonts.gstatic.com']) {
      assert.ok(csp.includes(part), `CSP is missing ${part}`);
    }
    assert.ok(!csp.includes("script-src 'self' 'unsafe"), 'scripts must not allow inline code');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'same-origin');
    assert.match(res.headers.get('strict-transport-security') ?? '', /^max-age=\d+$/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(res.headers.get('permissions-policy') ?? '', /geolocation=\(self\)/);
    assert.equal(res.headers.get('x-powered-by'), null);
  });
});

test('plain http and development do not get HSTS or a CSP that would break hot reload', async () => {
  await withApp({ NODE_ENV: 'production' }, {}, async (app) => {
    const res = await app.get('/api/auth/me');
    assert.equal(res.headers.get('strict-transport-security'), null);
    assert.ok(res.headers.get('content-security-policy'));
  });
  await withApp({ APP_URL: 'https://nova.example.com' }, {}, async (app) => {
    const res = await app.get('/api/auth/me');
    assert.ok(res.headers.get('strict-transport-security'));
    assert.equal(res.headers.get('content-security-policy'), null);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  });
});

test('the login cookie is Secure only when APP_URL is https, and always HttpOnly and SameSite', async () => {
  await withApp({ APP_URL: 'https://nova.example.com' }, {}, async (app) => {
    const cookie = (await app.get('/auth/google')).headers.getSetCookie()[0];
    assert.match(cookie, /^nova_session=/);
    assert.match(cookie, /; Secure/);
    assert.match(cookie, /; HttpOnly/);
    assert.match(cookie, /; SameSite=Lax/);
  });
  await withApp({}, {}, async (app) => {
    const cookie = (await app.get('/auth/google')).headers.getSetCookie()[0];
    assert.doesNotMatch(cookie, /; Secure/);
    assert.match(cookie, /; HttpOnly/);
    assert.match(cookie, /; SameSite=Lax/);
  });
});

// ---- rate limits ------------------------------------------------------------------------------------------------

test('the rate limiter counts per key and starts a new window', () => {
  let now = 0;
  const limiter = new RateLimiter(1000, 2, () => now);
  assert.equal(limiter.hit('a').allowed, true);
  assert.equal(limiter.hit('a').allowed, true);
  const blocked = limiter.hit('a');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 1);
  assert.equal(limiter.hit('b').allowed, true);
  now = 1001;
  assert.equal(limiter.hit('a').allowed, true);
});

test('the rate limiter keeps its memory bounded', () => {
  const limiter = new RateLimiter(60_000, 5, () => 0);
  for (let i = 0; i < 25_000; i++) limiter.hit(`ip-${i}`);
  assert.ok((limiter as unknown as { windows: Map<string, unknown> }).windows.size <= 10_000);
});

test('the default limits leave room for a Nova that checks in every second', () => {
  assert.ok(DEFAULT_LIMITS.sync.max / (DEFAULT_LIMITS.sync.windowMs / 1000) >= 2);
  assert.ok(DEFAULT_LIMITS.auth.max >= 20);
});

test('too many sign-in attempts are sent back to the page with a clear code', async () => {
  await withApp({}, { limits: { auth: { windowMs: 60_000, max: 3 } } }, async (app) => {
    for (let i = 0; i < 3; i++) assert.equal((await app.get('/auth/google')).status, 302);
    const res = await app.get('/auth/google');
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/?auth_error=rate_limited');
    assert.ok(Number(res.headers.get('retry-after')) >= 1);
    assert.equal(res.headers.getSetCookie().length, 0, 'no session may be started when blocked');
    // The rest of the app is not affected.
    assert.equal((await app.get('/api/auth/me')).status, 200);
  });
});

test('the ESP32 check-in has its own limit and answers 429 with Retry-After', async () => {
  await withApp({}, { limits: { sync: { windowMs: 60_000, max: 3 } } }, async (app) => {
    const token = await deviceToken(app);
    for (let i = 0; i < 3; i++) assert.equal((await sync(app, token)).status, 200);
    const res = await sync(app, token);
    assert.equal(res.status, 429);
    assert.ok(Number(res.headers.get('retry-after')) >= 1);
    assert.equal(((await res.json()) as { code: string }).code, 'rate_limited');
    assert.equal((await app.get('/healthz')).status, 200);
  });
});

test('a real Nova (one check-in every 5 s, bursts of one a second) never reaches the default limit', async () => {
  await withApp({}, {}, async (app) => {
    const token = await deviceToken(app);
    for (let i = 0; i < 60; i++) assert.equal((await sync(app, token)).status, 200);
  });
});

test('the web API limit applies to browsers and the briefing has a tighter one', async () => {
  await withApp({}, { limits: { api: { windowMs: 60_000, max: 4 }, briefing: { windowMs: 60_000, max: 1 } } }, async (app) => {
    const cookie = await app.signIn();
    const post = () =>
      fetch(`${app.base}/api/briefing`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: '{}' });
    assert.notEqual((await post()).status, 429);
    const second = await post();
    assert.equal(second.status, 429);
    assert.match(((await second.json()) as { error: string }).error, /briefing/i);
    // Two briefing requests plus two reads use up the four calls of this minute.
    assert.equal((await app.get('/api/state', { cookie })).status, 200);
    assert.equal((await app.get('/api/state', { cookie })).status, 200);
    assert.equal((await app.get('/api/state', { cookie })).status, 429);
  });
});

test('behind a proxy the visitor address counts, not the proxy address', async () => {
  const limits = { sync: { windowMs: 60_000, max: 2 } };
  await withApp({ TRUST_PROXY: '1' }, { limits }, async (app) => {
    const token = await deviceToken(app);
    assert.equal((await sync(app, token, '203.0.113.5')).status, 200);
    assert.equal((await sync(app, token, '203.0.113.5')).status, 200);
    assert.equal((await sync(app, token, '203.0.113.5')).status, 429);
    assert.equal((await sync(app, token, '203.0.113.6')).status, 200);
  });
  // Without TRUST_PROXY a forged header must not give anybody a fresh allowance.
  await withApp({}, { limits }, async (app) => {
    const token = await deviceToken(app);
    assert.equal((await sync(app, token, '203.0.113.5')).status, 200);
    assert.equal((await sync(app, token, '203.0.113.6')).status, 200);
    assert.equal((await sync(app, token, '203.0.113.7')).status, 429);
  });
});

// ---- body limits -------------------------------------------------------------------------------------------------

test('oversized JSON bodies are refused with 413', async () => {
  await withApp({}, {}, async (app) => {
    const token = await deviceToken(app);
    const big = await sync(app, token, undefined, { pad: 'x'.repeat(20_000) });
    assert.equal(big.status, 413);

    const cookie = await app.signIn();
    const res = await fetch(`${app.base}/api/state`, {
      method: 'PUT',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: { pad: 'x'.repeat(300_000) } }),
    });
    assert.equal(res.status, 413);
    assert.equal(((await res.json()) as { error: string }).error, 'Request is too large.');
  });
});

// ---- request log -------------------------------------------------------------------------------------------------

test('the request log has no tokens, codes or query strings, and skips routine traffic', async () => {
  const lines: string[] = [];
  await withApp({}, { requestLog: (l) => lines.push(l) }, async (app) => {
    const token = await deviceToken(app);
    await sync(app, token); // routine: not logged
    await sync(app, 'wrong-token-value'); // failure: logged
    await app.get('/auth/google/callback?code=SECRET-CODE&state=SECRET-STATE');
    await app.get('/api/auth/me?x=1');

    const text = lines.join('\n');
    for (const secret of [token, 'wrong-token-value', 'SECRET-CODE', 'SECRET-STATE', 'x=1', 'nova_session']) {
      assert.ok(!text.includes(secret), `the log contains ${secret}`);
    }
    assert.ok(lines.some((l) => / POST \/api\/esp32\/sync 401 \d+ms ip=/.test(l)));
    assert.ok(lines.some((l) => l.includes('GET /auth/google/callback ')));
    assert.ok(lines.some((l) => / GET \/auth\/google 302 /.test(l)));
    assert.ok(!lines.some((l) => / POST \/api\/esp32\/sync 200 /.test(l)));
    assert.match(lines[0], /^\d{4}-\d\d-\d\dT[\d:.]+Z [A-Z]+ \//);
  });
});

// ---- the AI briefing through the real routes -------------------------------------------------------------------------

test('the ESP32 check-in never calls Gemini, and the briefing route works with a fake Gemini', async () => {
  let geminiCalls = 0;
  const fakeFetch = (async () => {
    geminiCalls += 1;
    const text = JSON.stringify({ summaryLine: 'Fine day', highlights: ['a'], tips: ['b'], voiceScript: 'Good morning.' });
    return new Response(JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'text', text }] }] }), { status: 200 });
  }) as typeof fetch;

  await withApp({ GEMINI_API_KEY: 'test-key' }, { briefing: { fetch: fakeFetch, log: () => {} } }, async (app) => {
    const cookie = await app.signIn();
    const token = await deviceToken(app);
    for (let i = 0; i < 5; i++) assert.equal((await sync(app, token)).status, 200);
    assert.equal(geminiCalls, 0);

    const post = () =>
      fetch(`${app.base}/api/briefing`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ userName: 'Sam' }) });
    const first = (await (await post()).json()) as { briefing: { summaryLine: string } };
    assert.equal(first.briefing.summaryLine, 'Fine day');
    await post();
    assert.equal(geminiCalls, 1, 'the second request is served from the cache');

    const reply = (await (await sync(app, token)).json()) as { snapshot: { briefing: string } };
    assert.match(reply.snapshot.briefing, /Good morning\./);
    assert.equal(geminiCalls, 1);
  });
});

test('when Gemini is down the briefing route answers 502 with a ready-made plain fallback', async () => {
  const fakeFetch = (async () => new Response('{"error":{"message":"high demand"}}', { status: 503 })) as typeof fetch;
  await withApp(
    { GEMINI_API_KEY: 'test-key' },
    { briefing: { fetch: fakeFetch, sleep: async () => {}, log: () => {} } },
    async (app) => {
      const cookie = await app.signIn();
      const res = await fetch(`${app.base}/api/briefing`, {
        method: 'POST',
        headers: { cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ tasks: [{ title: 'x', status: 'needsAction' }] }),
      });
      assert.equal(res.status, 502);
      const body = (await res.json()) as { code: string; fallback: { summaryLine: string } };
      assert.equal(body.code, 'ai_unavailable');
      assert.match(body.fallback.summaryLine, /1 open task/);
    },
  );
});

// ---- session secret ----------------------------------------------------------------------------------------------

test('SESSION_SECRET replaces data/secret.key and survives a move to a new data folder', () => {
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-secret-a-'));
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-secret-b-'));
  try {
    const secret = 'a-long-random-session-secret-of-40-chars!!';
    const a = loadSecret(dirA, secret);
    const b = loadSecret(dirB, secret);
    assert.deepEqual(a, b);
    assert.equal(fs.existsSync(path.join(dirA, 'secret.key')), false);
    assert.equal(verifySession(b, signSession(a, 'user-1')), 'user-1');
    assert.equal(verifySession(loadSecret(dirB, `${secret}x`), signSession(a, 'user-1')), null);

    // Without it the old behaviour stays: a key file is created once and reused.
    const first = loadSecret(dirA);
    assert.equal(fs.existsSync(path.join(dirA, 'secret.key')), true);
    assert.deepEqual(loadSecret(dirA), first);
    assert.notDeepEqual(first, a);
  } finally {
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
  }
});

// ---- graceful shutdown -------------------------------------------------------------------------------------------

function fakeServer() {
  const calls: string[] = [];
  let onClose: (() => void) | undefined;
  return {
    calls,
    finishClose: () => onClose?.(),
    server: {
      close(cb?: () => void) {
        calls.push('close');
        onClose = cb;
      },
      closeIdleConnections: () => calls.push('closeIdle'),
      closeAllConnections: () => calls.push('closeAll'),
    },
  };
}

test('SIGTERM saves the data first, closes idle connections and exits once', () => {
  const fake = fakeServer();
  const order: string[] = [];
  const shutdown = createShutdown({
    server: fake.server,
    flush: () => order.push('flush'),
    exit: (code) => order.push(`exit${code}`),
    log: () => {},
    graceMs: 60_000,
  });

  shutdown('SIGTERM');
  shutdown('SIGINT'); // a second signal does nothing
  assert.deepEqual(order, ['flush']);
  assert.deepEqual(fake.calls, ['close', 'closeIdle']);

  fake.finishClose();
  assert.deepEqual(order, ['flush', 'flush', 'exit0']);
});

test('a connection that will not close is cut after the grace time and the data is saved again', async () => {
  const fake = fakeServer();
  const order: string[] = [];
  const done = new Promise<void>((resolve) => {
    const shutdown = createShutdown({
      server: fake.server,
      flush: () => order.push('flush'),
      exit: (code) => {
        order.push(`exit${code}`);
        resolve();
      },
      graceMs: 20,
    });
    shutdown('SIGTERM');
  });
  // Keep the process alive: the grace timer is unref'd on purpose.
  const keepAlive = setTimeout(() => {}, 2000);
  await done;
  clearTimeout(keepAlive);
  assert.deepEqual(fake.calls, ['close', 'closeIdle', 'closeAll']);
  assert.deepEqual(order, ['flush', 'flush', 'exit0']);
});

test('a failing save is reported but does not stop the shutdown', () => {
  const fake = fakeServer();
  const logs: string[] = [];
  const exits: number[] = [];
  const shutdown = createShutdown({
    server: fake.server,
    flush: () => {
      throw new Error('disk full');
    },
    exit: (code) => exits.push(code),
    log: (m) => logs.push(m),
  });
  shutdown('SIGTERM');
  fake.finishClose();
  assert.ok(logs.some((l) => l.includes('disk full')));
  assert.deepEqual(exits, [0]);
});
