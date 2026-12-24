import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSettingsHash, isSettingsSection, parseSettingsHash } from './settingsNav';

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
