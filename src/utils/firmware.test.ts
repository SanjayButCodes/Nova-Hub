import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanVersionInput,
  compareVersions,
  describeUpdateError,
  describeUpdateSteps,
  formatBytes,
  isUpdateBusy,
  mapFirmwareError,
  MAX_FIRMWARE_BYTES,
  minutesSince,
  relateVersions,
  validateFirmwareFile,
} from './firmware';

test('formatBytes picks a readable unit', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2 KB');
  assert.equal(formatBytes(1_500_000), '1.43 MB');
  assert.equal(formatBytes(null), '-');
  assert.equal(formatBytes(-1), '-');
});

test('validateFirmwareFile accepts a normal image and rejects the rest', () => {
  assert.equal(validateFirmwareFile({ name: 'nova.ino.bin', size: 1_000_000 }), null);
  assert.match(validateFirmwareFile({ name: 'nova.ino.bin', size: 5_000 }) ?? '', /at least/);
  assert.equal(validateFirmwareFile({ name: 'NOVA.INO.BIN', size: MAX_FIRMWARE_BYTES }), null);
  assert.match(validateFirmwareFile({ name: 'notes.txt', size: 10 }) ?? '', /\.bin/);
  assert.match(validateFirmwareFile({ name: 'nova.ino.bootloader.bin', size: 10 }) ?? '', /bootloader/);
  assert.match(validateFirmwareFile({ name: 'nova.ino.partitions.bin', size: 10 }) ?? '', /partition/);
  assert.match(validateFirmwareFile({ name: 'nova.ino.bin', size: 0 }) ?? '', /empty/);
  assert.match(validateFirmwareFile({ name: 'nova.ino.bin', size: MAX_FIRMWARE_BYTES + 1 }) ?? '', /at most/);
});

test('cleanVersionInput strips spaces and caps the length', () => {
  assert.equal(cleanVersionInput('v 1.2.3 beta!'), 'v1.2.3beta');
  assert.equal(cleanVersionInput('1.2.3-abcdefghijklmnopqrstuvwxyz').length, 16);
});

test('compareVersions orders numbers numerically', () => {
  assert.equal(compareVersions('1.10.0', '1.9.0') > 0, true);
  assert.equal(compareVersions('1.2', '1.2.0'), 0);
  assert.equal(compareVersions('v2.0.0', '2.0.0'), 0);
  assert.equal(compareVersions('0.9.9', '1.0.0') < 0, true);
  assert.equal(compareVersions('1.0.0-b', '1.0.0-a') > 0, true);
  assert.equal(compareVersions('1.0.1', '1.0.0-rc1') > 0, true);
});

test('relateVersions tells whether an update is worth installing', () => {
  assert.equal(relateVersions('1.0.0', '1.1.0'), 'update');
  assert.equal(relateVersions('1.1.0', '1.1.0'), 'same');
  assert.equal(relateVersions('1.2.0', '1.1.0'), 'older');
  assert.equal(relateVersions(null, '1.1.0'), 'unknown');
  assert.equal(relateVersions('1.0.0', null), 'unknown');
});

test('mapFirmwareError gives plain messages', () => {
  assert.match(mapFirmwareError(null), /cannot be reached/);
  assert.match(mapFirmwareError(401), /signed out/);
  assert.match(mapFirmwareError(413), /too big/);
  assert.match(mapFirmwareError(400, 'Image too large'), /too big/);
  assert.match(mapFirmwareError(415), /firmware image/);
  assert.match(mapFirmwareError(500), /could not save/);
  assert.equal(mapFirmwareError(400, 'Version is not valid'), 'Version is not valid');
  assert.match(mapFirmwareError(418), /HTTP 418/);
});

test('describeUpdateError maps what the Nova reports', () => {
  assert.match(describeUpdateError('sha256 mismatch'), /checksum/);
  assert.match(describeUpdateError('Update.begin failed: not enough space'), /does not fit/);
  assert.match(describeUpdateError('wifi lost'), /connection/);
  assert.match(describeUpdateError('http 404'), /download/);
  assert.match(describeUpdateError('flash write failed'), /write/);
  assert.match(describeUpdateError('No answer from the Nova'), /stopped answering/);
  assert.match(describeUpdateError('The Nova restarted on the old version.'), /old version/);
  assert.match(describeUpdateError('weird thing'), /weird thing/);
  assert.match(describeUpdateError(null), /did not finish/);
});

test('update steps follow the state', () => {
  const states = (s: Parameters<typeof describeUpdateSteps>[0]) => describeUpdateSteps(s).map((x) => x.state);
  assert.deepEqual(states({ state: 'idle' }), ['todo', 'todo', 'todo']);
  assert.deepEqual(states({ state: 'queued' }), ['active', 'todo', 'todo']);
  assert.deepEqual(states({ state: 'running' }), ['done', 'active', 'todo']);
  assert.deepEqual(states({ state: 'ok' }), ['done', 'done', 'done']);
  assert.deepEqual(states({ state: 'failed' }), ['done', 'failed', 'todo']);
  assert.deepEqual(states(null), ['todo', 'todo', 'todo']);
});

test('isUpdateBusy is true only while queued or running', () => {
  assert.equal(isUpdateBusy({ state: 'queued' }), true);
  assert.equal(isUpdateBusy({ state: 'running' }), true);
  assert.equal(isUpdateBusy({ state: 'ok' }), false);
  assert.equal(isUpdateBusy({ state: 'idle' }), false);
  assert.equal(isUpdateBusy(undefined), false);
});

test('minutesSince handles missing and bad times', () => {
  const now = Date.parse('2026-01-01T12:10:00Z');
  assert.equal(minutesSince('2026-01-01T12:00:00Z', now), 10);
  assert.equal(minutesSince('2026-01-01T12:20:00Z', now), 0);
  assert.equal(minutesSince(null, now), null);
  assert.equal(minutesSince('nope', now), null);
});
