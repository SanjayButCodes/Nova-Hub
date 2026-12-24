import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadConfig, parseBackupKeep, parseTrustProxy } from './config';
import { checkDataDir, checkEnv, formatEnvReport } from './env';

const GOOD = {
  APP_URL: 'https://nova.example.com',
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
  ALLOWED_EMAILS: 'me@example.com',
  TRUST_PROXY: '1',
  GEMINI_API_KEY: 'k',
};

test('a complete hosted setup has nothing to complain about', () => {
  assert.deepEqual(checkEnv(GOOD, true), { errors: [], warnings: [] });
});

test('an empty local setup only produces notes', () => {
  const report = checkEnv({}, false);
  assert.deepEqual(report.errors, []);
  assert.equal(report.warnings.length, 2); // Google not set up, no Gemini key
});

test('broken values stop the server and say what to type instead', () => {
  const report = checkEnv(
    {
      PORT: 'abc',
      APP_URL: 'nova.example.com',
      TRUST_PROXY: 'maybe',
      SESSION_SECRET: 'short',
      BACKUP_KEEP: '-3',
      GOOGLE_CLIENT_ID: 'id',
    },
    true,
  );
  assert.equal(report.errors.length, 6);
  const text = formatEnvReport(report);
  assert.match(text, /PORT is "abc".*Fix: set PORT=3000/);
  assert.match(text, /APP_URL is "nova.example.com".*https:\/\/nova.example.com/);
  assert.match(text, /TRUST_PROXY is "maybe"/);
  assert.match(text, /SESSION_SECRET is only 5 characters/);
  assert.match(text, /BACKUP_KEEP is "-3"/);
  assert.match(text, /GOOGLE_CLIENT_SECRET is missing/);
  assert.match(text, /Nova Hub cannot start/);
});

test('the secret itself is never repeated in the messages', () => {
  const text = formatEnvReport(checkEnv({ SESSION_SECRET: 'hunter2', GOOGLE_CLIENT_ID: 'abc-id' }, true));
  assert.ok(!text.includes('hunter2'));
  assert.ok(!text.includes('abc-id'));
});

test('demo mode on a public address is refused, on localhost it is fine', () => {
  const bad = checkEnv({ ...GOOD, DEMO_MODE: 'true' }, true);
  assert.equal(bad.errors.length, 1);
  assert.match(bad.errors[0], /DEMO_MODE=true/);
  assert.deepEqual(checkEnv({ APP_URL: 'http://localhost:3710', DEMO_MODE: 'true', GEMINI_API_KEY: 'k' }, true), {
    errors: [],
    warnings: [],
  });
});

test('public http, a missing owner list and a missing proxy setting are called out', () => {
  const http = checkEnv({ ...GOOD, APP_URL: 'http://nova.example.com' }, true);
  assert.equal(http.errors.length, 0);
  assert.match(http.warnings.join('\n'), /not https/);

  const open = checkEnv({ ...GOOD, ALLOWED_EMAILS: '', TRUST_PROXY: '' }, true);
  assert.match(open.warnings.join('\n'), /ALLOWED_EMAILS is empty on a public address/);
  assert.match(open.warnings.join('\n'), /TRUST_PROXY is not set/);

  const typo = checkEnv({ ...GOOD, ALLOWED_EMAILS: 'me@example.com, nobody' }, true);
  assert.match(typo.warnings.join('\n'), /not email addresses: nobody/);
});

test('TRUST_PROXY and BACKUP_KEEP are read the way the README says', () => {
  assert.equal(parseTrustProxy(undefined), false);
  assert.equal(parseTrustProxy('false'), false);
  assert.equal(parseTrustProxy('0'), false);
  assert.equal(parseTrustProxy('true'), 1);
  assert.equal(parseTrustProxy('2'), 2);
  assert.equal(parseTrustProxy('loopback, 172.16.0.0/12'), 'loopback,172.16.0.0/12');
  assert.equal(parseTrustProxy('::1'), '::1');
  assert.equal(parseTrustProxy('nonsense'), null);
  assert.equal(parseTrustProxy('999'), null);

  assert.equal(parseBackupKeep(undefined), null);
  assert.equal(parseBackupKeep('0'), 0);
  assert.equal(parseBackupKeep('10'), 10);
  assert.equal(parseBackupKeep('101'), null);
  assert.equal(parseBackupKeep('1.5'), null);

  const cfg = loadConfig({ TRUST_PROXY: '1', SESSION_SECRET: ` ${'s'.repeat(40)} `, BACKUP_KEEP: '3', APP_URL: 'https://x.example' }, '/tmp');
  assert.equal(cfg.trustProxy, 1);
  assert.equal(cfg.sessionSecret, 's'.repeat(40));
  assert.equal(cfg.backupKeep, 3);
  assert.equal(cfg.secureCookies, true);
  assert.equal(loadConfig({}, '/tmp').backupKeep, 10);
  assert.equal(loadConfig({}, '/tmp').trustProxy, false);
});

test('the data folder check says why a folder cannot be used', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-env-'));
  try {
    assert.equal(checkDataDir(path.join(dir, 'new', 'data')), null);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'new', 'data')), []);

    const file = path.join(dir, 'a-file');
    fs.writeFileSync(file, 'x');
    const problem = checkDataDir(path.join(file, 'data'));
    assert.match(problem ?? '', /DATA_DIR ".*" cannot be written \(\w+\)/);
    assert.match(problem ?? '', /Fix:/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
