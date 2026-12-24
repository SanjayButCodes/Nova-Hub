import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSettingsHash,
  isSettingsSection,
  parseSettingsHash,
  parseSettingsTarget,
  SettingsNavigator,
  settingsBackAction,
  type SettingsView,
} from './settingsNav';

test('parseSettingsHash reads section deep links', () => {
  assert.deepEqual(parseSettingsHash('#settings/ai'), { open: true, section: 'ai' });
  assert.deepEqual(parseSettingsHash('#settings/NOVA'), { open: true, section: 'nova' });
  assert.deepEqual(parseSettingsHash('#settings'), { open: true, section: 'account' });
  assert.deepEqual(parseSettingsHash('#settings/'), { open: true, section: 'account' });
  assert.deepEqual(parseSettingsHash('#settings/unknown'), { open: true, section: 'account' });
});

test('parseSettingsHash ignores other hashes', () => {
  assert.equal(parseSettingsHash('').open, false);
  assert.equal(parseSettingsHash('#top').open, false);
  assert.equal(parseSettingsHash('#settingsx').open, false);
});

test('buildSettingsHash round-trips every section', () => {
  for (const id of ['account', 'nova', 'notifications', 'appearance', 'ai', 'firmware', 'about'] as const) {
    assert.deepEqual(parseSettingsHash(buildSettingsHash(id)), { open: true, section: id });
  }
});

test('isSettingsSection guards unknown values', () => {
  assert.equal(isSettingsSection('firmware'), true);
  assert.equal(isSettingsSection('nope'), false);
  assert.equal(isSettingsSection(null), false);
});

test('parseSettingsTarget tells the list apart from a section', () => {
  assert.deepEqual(parseSettingsTarget('#settings'), { open: true, section: null });
  assert.deepEqual(parseSettingsTarget('#settings/ai'), { open: true, section: 'ai' });
  assert.deepEqual(parseSettingsTarget('#settings/nope'), { open: true, section: null });
  assert.deepEqual(parseSettingsTarget('#other'), { open: false, section: null });
  assert.equal(buildSettingsHash(null), '#settings');
});

test('settingsBackAction goes up a level on phones before it closes', () => {
  assert.equal(settingsBackAction({ open: false, section: null }, false), 'none');
  assert.equal(settingsBackAction({ open: true, section: 'ai' }, false), 'up');
  assert.equal(settingsBackAction({ open: true, section: null }, false), 'close');
  assert.equal(settingsBackAction({ open: true, section: 'ai' }, true), 'close');
});

/** A tiny model of the browser history: go() lands later, then popstate and hashchange both call sync(). */
class FakeBrowser {
  entries: Array<{ hash: string; state: unknown }>;
  index = 0;
  queue: number[] = [];
  views: SettingsView[] = [];
  nav: SettingsNavigator;

  constructor(startHash = '') {
    this.entries = [{ hash: startHash, state: null }];
    this.nav = new SettingsNavigator(
      {
        getHash: () => this.entries[this.index].hash,
        getHistoryState: () => this.entries[this.index].state,
        baseUrl: () => '/',
        pushState: (state, url) => {
          this.entries = this.entries.slice(0, this.index + 1);
          this.entries.push({ hash: url.slice(1), state });
          this.index++;
        },
        replaceState: (state, url) => {
          this.entries[this.index] = { hash: url.slice(1), state };
        },
        go: (delta) => this.queue.push(delta),
      },
      (view) => this.views.push(view),
      0,
    );
    this.nav.sync();
  }

  get hash(): string {
    return this.entries[this.index].hash;
  }

  /** The user (or the Android Back button) presses Back/Forward. */
  userGo(delta: number): void {
    this.queue.push(delta);
    this.flush();
  }

  flush(): void {
    while (this.queue.length > 0) {
      const delta = this.queue.shift() as number;
      this.index = Math.min(this.entries.length - 1, Math.max(0, this.index + delta));
      this.nav.sync();
      this.nav.sync();
    }
  }
}

test('open A, close, open A, open B, close, open B works with every flush', () => {
  const b = new FakeBrowser();
  const steps: Array<() => void> = [
    () => b.nav.open('ai'),
    () => b.nav.close(),
    () => b.nav.open('ai'),
    () => b.nav.open('firmware'),
    () => b.nav.close(),
    () => b.nav.open('firmware'),
  ];
  const expected: SettingsView[] = [
    { open: true, section: 'ai' },
    { open: false, section: null },
    { open: true, section: 'ai' },
    { open: true, section: 'firmware' },
    { open: false, section: null },
    { open: true, section: 'firmware' },
  ];
  steps.forEach((step, i) => {
    step();
    b.flush();
    assert.deepEqual(b.nav.getView(), expected[i], `step ${i}`);
    assert.equal(parseSettingsTarget(b.hash).open, expected[i].open, `url step ${i}`);
  });
  b.nav.close();
  b.flush();
  assert.equal(b.index, 0);
  assert.equal(b.hash, '');
});

test('closing and reopening before the history traversal lands keeps Settings open', () => {
  const b = new FakeBrowser();
  b.nav.open('ai');
  b.nav.close();
  b.nav.open('ai');
  assert.deepEqual(b.nav.getView(), { open: true, section: 'ai' });
  b.flush();
  assert.deepEqual(b.nav.getView(), { open: true, section: 'ai' });
  assert.equal(b.hash, '#settings/ai');
  b.userGo(-1);
  assert.deepEqual(b.nav.getView(), { open: false, section: null });
  assert.equal(b.hash, '');
});

test('closing, then opening another section before the traversal lands', () => {
  const b = new FakeBrowser();
  b.nav.open('ai');
  b.nav.close();
  b.nav.open('about');
  b.flush();
  assert.deepEqual(b.nav.getView(), { open: true, section: 'about' });
  assert.equal(b.hash, '#settings/about');
  b.nav.close();
  b.flush();
  assert.equal(b.index, 0);
});

test('double close is harmless', () => {
  const b = new FakeBrowser();
  b.nav.open('nova');
  assert.equal(b.nav.close(), true);
  assert.equal(b.nav.close(), false);
  b.flush();
  assert.equal(b.index, 0);
  assert.equal(b.nav.getView().open, false);
});

test('browser Back and Forward open and close Settings', () => {
  const b = new FakeBrowser();
  b.nav.open('notifications');
  b.userGo(-1);
  assert.equal(b.nav.getView().open, false);
  b.userGo(1);
  assert.deepEqual(b.nav.getView(), { open: true, section: 'notifications' });
  b.userGo(-1);
  assert.equal(b.nav.getView().open, false);
  b.nav.open('appearance');
  assert.deepEqual(b.nav.getView(), { open: true, section: 'appearance' });
  assert.equal(b.entries.length, 2);
});

test('wide screens switch tabs with replace, so one Back closes', () => {
  const b = new FakeBrowser();
  b.nav.open(null);
  for (const id of ['nova', 'ai', 'about'] as const) b.nav.open(id, { replace: true });
  assert.equal(b.entries.length, 2);
  assert.equal(b.hash, '#settings/about');
  b.userGo(-1);
  assert.equal(b.nav.getView().open, false);
});

test('phones: list, section, back up, then close', () => {
  const b = new FakeBrowser();
  b.nav.open(null);
  assert.deepEqual(b.nav.getView(), { open: true, section: null });
  b.nav.open('firmware');
  assert.equal(b.entries.length, 3);
  b.nav.open('about'); // a link inside a section swaps the section, no deeper level
  assert.equal(b.entries.length, 3);
  assert.deepEqual(b.nav.getView(), { open: true, section: 'about' });
  assert.equal(b.nav.up(), true);
  assert.deepEqual(b.nav.getView(), { open: true, section: null });
  b.flush();
  assert.equal(b.hash, '#settings');
  assert.equal(b.nav.up(), false);
  b.nav.open('ai'); // reopen a section after going up
  b.flush();
  assert.deepEqual(b.nav.getView(), { open: true, section: 'ai' });
  b.userGo(-1); // hardware Back from the section: back to the list
  assert.deepEqual(b.nav.getView(), { open: true, section: null });
  b.userGo(-1);
  assert.equal(b.nav.getView().open, false);
  assert.equal(b.index, 0);
});

test('phones: closing from a section pops both levels', () => {
  const b = new FakeBrowser();
  b.nav.open(null);
  b.nav.open('nova');
  b.nav.close();
  b.flush();
  assert.equal(b.index, 0);
  assert.equal(b.hash, '');
  assert.equal(b.nav.getView().open, false);
});

test('phones: up and then close before the first traversal lands', () => {
  const b = new FakeBrowser();
  b.nav.open(null);
  b.nav.open('nova');
  b.nav.up();
  b.nav.close();
  b.flush();
  assert.equal(b.index, 0);
  assert.equal(b.nav.getView().open, false);
});

test('a deep link opens the section and closing clears the hash without leaving the page', () => {
  const b = new FakeBrowser('#settings/ai');
  assert.deepEqual(b.nav.getView(), { open: true, section: 'ai' });
  b.nav.close();
  assert.equal(b.queue.length, 0);
  assert.equal(b.hash, '');
  assert.equal(b.nav.getView().open, false);
  b.nav.open('ai');
  b.flush();
  assert.deepEqual(b.nav.getView(), { open: true, section: 'ai' });
  b.nav.open('nova');
  assert.equal(b.hash, '#settings/nova');
  b.nav.close();
  b.flush();
  assert.equal(b.nav.getView().open, false);
  assert.equal(b.index, 0);
});
