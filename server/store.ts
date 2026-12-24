import fs from 'node:fs';
import path from 'node:path';
import type { HubState } from '../src/types/hub';
import { randomToken, sha256Hex } from './util';

export interface StoredBriefing {
  summaryLine: string;
  highlights: string[];
  tips: string[];
  voiceScript: string;
  updatedAt: string;
}

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  googleRefreshToken: string | null;
  googleScopes: string[];
  /** Secret the ESP32 sends as "Authorization: Bearer <token>". */
  deviceToken: string;
  state: HubState | null;
  /** Goes up every time the saved state changes, so other browsers know to reload it. */
  stateRev: number;
  briefing: StoredBriefing | null;
  createdAt: string;
  /** Goes up on logout; session tokens carry the value they were issued at. Missing means 0. */
  sessionVersion?: number;
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const DEFAULT_BACKUP_KEEP = 10;
const DEFAULT_BACKUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
const RETRY_SAVE_MS = 5000;

export interface StoreOptions {
  /** Dated copies kept per user in DATA_DIR/backups. 0 turns backups off. */
  backupKeep?: number;
  /** A new copy is made only when the newest one is older than this. */
  backupIntervalMs?: number;
  now?: () => number;
}

/** 20261223T163000Z: sorts in time order and contains no dots, so "<id>.<stamp>.json" splits cleanly. */
function backupStamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

function stampToMs(stamp: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(stamp);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : 0;
}

function parseUserFile(file: string): UserRecord {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as UserRecord;
}

/** Keeps one small JSON file per user inside DATA_DIR/users, plus rolling copies in DATA_DIR/backups. */
export class Store {
  private users = new Map<string, UserRecord>();
  private tokenIndex = new Map<string, string>();
  private dirty = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private readonly usersDir: string;
  private readonly backupsDir: string;
  private readonly backupKeep: number;
  private readonly backupIntervalMs: number;
  private readonly now: () => number;

  constructor(
    readonly dataDir: string,
    options: StoreOptions = {},
  ) {
    this.usersDir = path.join(dataDir, 'users');
    this.backupsDir = path.join(dataDir, 'backups');
    this.backupKeep = options.backupKeep ?? DEFAULT_BACKUP_KEEP;
    this.backupIntervalMs = options.backupIntervalMs ?? DEFAULT_BACKUP_INTERVAL_MS;
    this.now = options.now ?? Date.now;
    fs.mkdirSync(this.usersDir, { recursive: true, mode: 0o700 });

    for (const file of fs.readdirSync(this.usersDir)) {
      if (!file.endsWith('.json')) continue;
      const record = this.readUserFile(file);
      if (record && ID_PATTERN.test(record.id) && record.deviceToken) {
        this.users.set(record.id, record);
        this.tokenIndex.set(sha256Hex(record.deviceToken), record.id);
      }
    }
    for (const id of this.users.keys()) this.backUp(id);
  }

  /** Reads one user file. A damaged file is replaced by the newest good backup when there is one. */
  private readUserFile(file: string): UserRecord | null {
    const full = path.join(this.usersDir, file);
    try {
      return parseUserFile(full);
    } catch {
      const id = file.slice(0, -'.json'.length);
      const restored = ID_PATTERN.test(id) ? this.restoreFromBackup(id) : null;
      if (!restored) {
        console.warn(`Skipping unreadable user file: ${file}`);
        return null;
      }
      try {
        fs.renameSync(full, `${full}.corrupt`);
      } catch {
        // The restored copy is written over it on the next save anyway.
      }
      this.dirty.add(restored.id);
      this.armTimer(300);
      console.warn(`User file ${file} was damaged. Restored it from the newest backup.`);
      return restored;
    }
  }

  private backupFiles(id: string): string[] {
    try {
      return fs
        .readdirSync(this.backupsDir)
        .filter((f) => f.startsWith(`${id}.`) && f.endsWith('.json') && f.split('.').length === 3)
        .sort();
    } catch {
      return [];
    }
  }

  private restoreFromBackup(id: string): UserRecord | null {
    for (const name of this.backupFiles(id).reverse()) {
      try {
        const record = parseUserFile(path.join(this.backupsDir, name));
        if (ID_PATTERN.test(record.id) && record.deviceToken) return record;
      } catch {
        // Try the next older copy.
      }
    }
    return null;
  }

  /** Copies the user file that is on disk right now into DATA_DIR/backups, at most once per backup interval. */
  private backUp(id: string): void {
    if (this.backupKeep <= 0) return;
    const source = path.join(this.usersDir, `${id}.json`);
    try {
      const existing = this.backupFiles(id);
      const newest = existing.length > 0 ? existing[existing.length - 1].split('.')[1] : '';
      if (newest && this.now() - stampToMs(newest) < this.backupIntervalMs) return;
      parseUserFile(source); // never keep a copy of a damaged file

      fs.mkdirSync(this.backupsDir, { recursive: true, mode: 0o700 });
      const target = path.join(this.backupsDir, `${id}.${backupStamp(this.now())}.json`);
      fs.copyFileSync(source, target);
      fs.chmodSync(target, 0o600);
      for (const old of this.backupFiles(id).slice(0, -this.backupKeep)) {
        fs.rmSync(path.join(this.backupsDir, old), { force: true });
      }
    } catch {
      // No file yet, or the copy failed: saving the user must not depend on it.
    }
  }

  listUsers(): UserRecord[] {
    return [...this.users.values()];
  }

  getUser(id: string): UserRecord | undefined {
    return this.users.get(id);
  }

  findByDeviceToken(token: string): UserRecord | undefined {
    const id = this.tokenIndex.get(sha256Hex(token));
    return id ? this.users.get(id) : undefined;
  }

  createUser(profile: { id: string; email: string; name: string }): UserRecord {
    if (!ID_PATTERN.test(profile.id)) throw new Error('Invalid user id.');
    const record: UserRecord = {
      id: profile.id,
      email: profile.email,
      name: profile.name,
      googleRefreshToken: null,
      googleScopes: [],
      deviceToken: randomToken(32),
      state: null,
      stateRev: 0,
      briefing: null,
      createdAt: new Date().toISOString(),
    };
    this.users.set(record.id, record);
    this.tokenIndex.set(sha256Hex(record.deviceToken), record.id);
    this.markDirty(record.id);
    return record;
  }

  update(id: string, change: (user: UserRecord) => void): UserRecord {
    const user = this.users.get(id);
    if (!user) throw new Error('Unknown user.');
    const oldTokenHash = sha256Hex(user.deviceToken);
    change(user);
    const newTokenHash = sha256Hex(user.deviceToken);
    if (newTokenHash !== oldTokenHash) {
      this.tokenIndex.delete(oldTokenHash);
      this.tokenIndex.set(newTokenHash, user.id);
    }
    this.markDirty(id);
    return user;
  }

  rotateDeviceToken(id: string): string {
    const token = randomToken(32);
    this.update(id, (u) => {
      u.deviceToken = token;
    });
    return token;
  }

  /** Writes pending changes to disk right away (used on shutdown and in tests). */
  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    let failed = false;
    for (const id of [...this.dirty]) {
      const user = this.users.get(id);
      try {
        if (user) this.writeUser(user);
        this.dirty.delete(id);
      } catch (err) {
        failed = true;
        console.error('Could not save user data:', (err as NodeJS.ErrnoException).code ?? 'unknown error');
      }
    }
    // A full disk or a lost volume must not crash the server; try again shortly.
    if (failed) this.armTimer(RETRY_SAVE_MS);
  }

  private markDirty(id: string): void {
    this.dirty.add(id);
    this.armTimer(300);
  }

  private armTimer(ms: number): void {
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), ms);
    this.timer.unref();
  }

  /** Writes to a temporary file, forces it to disk, then renames it over the real file, so a crash never leaves half a file. */
  private writeUser(user: UserRecord): void {
    const file = path.join(this.usersDir, `${user.id}.json`);
    const temp = `${file}.tmp`;
    this.backUp(user.id);
    const fd = fs.openSync(temp, 'w', 0o600);
    try {
      fs.writeSync(fd, JSON.stringify(user, null, 2));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, file);
  }
}
