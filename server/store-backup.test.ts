import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Store } from './store';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'nova-backup-'));
}

const HOUR = 3600_000;
const START = Date.UTC(2026, 11, 23, 8, 0, 0);

function backups(dir: string, id = 'u1'): string[] {
  try {
    return fs.readdirSync(path.join(dir, 'backups')).filter((f) => f.startsWith(`${id}.`)).sort();
  } catch {
    return [];
  }
}

test('saving is atomic: the file is complete, private and no temporary file is left', () => {
  const dir = tempDir();
  try {
    const store = new Store(dir);
    store.createUser({ id: 'u1', email: 'me@example.com', name: 'Me' });
    store.flush();
    assert.deepEqual(fs.readdirSync(path.join(dir, 'users')), ['u1.json']);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'users', 'u1.json'), 'utf8')).email, 'me@example.com');
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, 'users', 'u1.json')).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a copy of each user file is made at start-up, then at most once per interval, newest ones kept', () => {
  const dir = tempDir();
  try {
    let now = START;
    const open = () => new Store(dir, { backupKeep: 3, backupIntervalMs: 6 * HOUR, now: () => now });

    let store = open();
    store.createUser({ id: 'u1', email: 'a@example.com', name: 'A' });
    store.flush(); // nothing on disk before this write, so nothing to copy yet
    assert.deepEqual(backups(dir), []);

    store.update('u1', (u) => {
      u.name = 'B';
    });
    store.flush();
    assert.equal(backups(dir).length, 1);
    assert.match(backups(dir)[0], /^u1\.20261223T080000Z\.json$/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'backups', backups(dir)[0]), 'utf8')).name, 'A');
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(path.join(dir, 'backups', backups(dir)[0])).mode & 0o777, 0o600);
    }

    now += 2 * HOUR;
    store.update('u1', (u) => {
      u.name = 'C';
    });
    store.flush();
    assert.equal(backups(dir).length, 1, 'too soon for a new copy');

    for (let i = 0; i < 5; i++) {
      now += 7 * HOUR;
      store = open(); // a start-up copies the file that is on disk
      store.update('u1', (u) => {
        u.name = `N${i}`;
      });
      store.flush();
    }
    assert.equal(backups(dir).length, 3);
    assert.ok(backups(dir)[2] > backups(dir)[0], 'the oldest copies were removed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('BACKUP_KEEP=0 turns backups off', () => {
  const dir = tempDir();
  try {
    const store = new Store(dir, { backupKeep: 0 });
    store.createUser({ id: 'u1', email: 'a@example.com', name: 'A' });
    store.flush();
    store.update('u1', (u) => {
      u.name = 'B';
    });
    store.flush();
    new Store(dir, { backupKeep: 0 });
    assert.equal(fs.existsSync(path.join(dir, 'backups')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a damaged user file is restored from the newest good backup', () => {
  const dir = tempDir();
  try {
    let now = START;
    const store = new Store(dir, { now: () => now });
    const user = store.createUser({ id: 'u1', email: 'a@example.com', name: 'Before' });
    store.update('u1', (u) => {
      u.googleRefreshToken = 'refresh-1';
    });
    store.flush();
    now += 7 * HOUR;
    new Store(dir, { now: () => now }); // start-up copy of the good file

    fs.writeFileSync(path.join(dir, 'users', 'u1.json'), '{"id": "u1", "devi');

    const reopened = new Store(dir, { now: () => now + HOUR });
    assert.equal(reopened.getUser('u1')?.googleRefreshToken, 'refresh-1');
    assert.equal(reopened.findByDeviceToken(user.deviceToken)?.id, 'u1');
    assert.ok(fs.existsSync(path.join(dir, 'users', 'u1.json.corrupt')));

    reopened.flush();
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'users', 'u1.json'), 'utf8')).googleRefreshToken, 'refresh-1');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a damaged file with no backup is skipped and left alone', () => {
  const dir = tempDir();
  try {
    fs.mkdirSync(path.join(dir, 'users'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'users', 'u9.json'), 'not json');
    assert.equal(new Store(dir).listUsers().length, 0);
    assert.equal(fs.readFileSync(path.join(dir, 'users', 'u9.json'), 'utf8'), 'not json');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a failing disk does not crash the server and the save is tried again', (t) => {
  if (process.platform === 'win32' || process.getuid?.() === 0) {
    t.skip('needs a normal user on a POSIX system');
    return;
  }
  const dir = tempDir();
  const errors: unknown[][] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => errors.push(args));
  try {
    const store = new Store(dir);
    store.createUser({ id: 'u1', email: 'a@example.com', name: 'A' });
    store.flush();

    fs.chmodSync(path.join(dir, 'users'), 0o500);
    store.update('u1', (u) => {
      u.name = 'B';
    });
    assert.doesNotThrow(() => store.flush());
    assert.equal(errors.length, 1);
    assert.match(String(errors[0][1]), /EACCES/);

    fs.chmodSync(path.join(dir, 'users'), 0o700);
    store.flush();
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'users', 'u1.json'), 'utf8')).name, 'B');
  } finally {
    fs.chmodSync(path.join(dir, 'users'), 0o700);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
