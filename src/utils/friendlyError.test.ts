import test from 'node:test';
import assert from 'node:assert/strict';
import {
  describeAge,
  friendlyErrorMessage,
  isNetworkError,
  SERVER_UNREACHABLE_MESSAGE,
} from './friendlyError';

test('isNetworkError recognises the wording of every browser', () => {
  assert.equal(isNetworkError(new TypeError('Failed to fetch')), true);
  assert.equal(isNetworkError(new TypeError('NetworkError when attempting to fetch resource.')), true);
  assert.equal(isNetworkError(new TypeError('Load failed')), true);
  assert.equal(isNetworkError('network error'), true);
  assert.equal(isNetworkError(new Error('Failed to fetch')), false);
  assert.equal(isNetworkError(new TypeError('x is not a function')), false);
  assert.equal(isNetworkError(null), false);
});

test('friendlyErrorMessage keeps readable server text and hides the rest', () => {
  const fallback = 'Unable to load Google Calendar.';
  assert.equal(friendlyErrorMessage(new TypeError('Failed to fetch'), fallback), SERVER_UNREACHABLE_MESSAGE);
  assert.equal(
    friendlyErrorMessage(new Error('Google is not connected. Please reconnect Google.'), fallback),
    'Google is not connected. Please reconnect Google.',
  );
  assert.equal(friendlyErrorMessage(new Error('Request failed (500).'), fallback), fallback);
  assert.equal(friendlyErrorMessage(new Error('Unexpected token < in JSON at position 0'), fallback), fallback);
  assert.equal(friendlyErrorMessage(new Error('<html>Bad gateway</html>'), fallback), fallback);
  assert.equal(friendlyErrorMessage(new Error('   '), fallback), fallback);
  assert.equal(friendlyErrorMessage('oops', fallback), fallback);
});

test('describeAge is short and rounds sensibly', () => {
  assert.equal(describeAge(0), 'just now');
  assert.equal(describeAge(44), 'just now');
  assert.equal(describeAge(45), '1 min ago');
  assert.equal(describeAge(5 * 60), '5 min ago');
  assert.equal(describeAge(3 * 3600 + 600), '3 h ago');
  assert.equal(describeAge(2 * 86400), '2 d ago');
  assert.equal(describeAge(-10), 'just now');
});
