import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampBriefingPreferences,
  hasPhrase,
  MAX_BRIEFING_PREFERENCES,
  phraseWouldOverflow,
  togglePhrase,
} from './briefingPrefs';

test('togglePhrase adds a phrase to empty and existing text', () => {
  assert.equal(togglePhrase('', 'Friendly tone'), 'Friendly tone.');
  assert.equal(togglePhrase('Keep it short', 'Friendly tone'), 'Keep it short. Friendly tone.');
  assert.equal(togglePhrase('Keep it short.', 'Friendly tone'), 'Keep it short. Friendly tone.');
});

test('togglePhrase removes a phrase that is already there, ignoring case', () => {
  assert.equal(togglePhrase('Friendly tone.', 'Friendly tone'), '');
  assert.equal(togglePhrase('A. Friendly tone. B.', 'friendly tone'), 'A. B.');
  assert.equal(togglePhrase('Practical, no fluff. Friendly tone.', 'Practical, no fluff'), 'Friendly tone.');
});

test('togglePhrase twice restores the text', () => {
  const start = 'I study maths.';
  assert.equal(togglePhrase(togglePhrase(start, 'Friendly tone'), 'Friendly tone'), start);
});

test('togglePhrase leaves the text alone when it would pass the limit', () => {
  const full = 'x'.repeat(MAX_BRIEFING_PREFERENCES - 5);
  assert.equal(togglePhrase(full, 'Friendly tone'), full);
  assert.equal(phraseWouldOverflow(full, 'Friendly tone'), true);
  assert.equal(phraseWouldOverflow('', 'Friendly tone'), false);
});

test('hasPhrase and clamp', () => {
  assert.equal(hasPhrase('Be Friendly tone ok', 'friendly tone'), true);
  assert.equal(hasPhrase('nothing', 'friendly tone'), false);
  assert.equal(clampBriefingPreferences('a'.repeat(500)).length, MAX_BRIEFING_PREFERENCES);
});
