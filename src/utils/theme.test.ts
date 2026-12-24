import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeThemePref, resolveTheme } from './theme';

test('normalizeThemePref only accepts the three known choices', () => {
  assert.equal(normalizeThemePref('dark'), 'dark');
  assert.equal(normalizeThemePref('light'), 'light');
  assert.equal(normalizeThemePref('auto'), 'auto');
  assert.equal(normalizeThemePref('blue'), 'auto');
  assert.equal(normalizeThemePref(null), 'auto');
  assert.equal(normalizeThemePref(undefined), 'auto');
});

test('auto follows the system, an explicit choice wins', () => {
  assert.equal(resolveTheme('auto', true), 'dark');
  assert.equal(resolveTheme('auto', false), 'light');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('dark', false), 'dark');
});
