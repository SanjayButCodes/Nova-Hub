import test from 'node:test';
import assert from 'node:assert/strict';
import {
  authErrorMessage,
  cooldownSecondsLeft,
  describeCountdown,
  minutesUntilTime,
  readBriefingFallback,
  restoreAtIndex,
  restoreSortedByTime,
  swipeTargetTab,
} from './today';

test('swipeTargetTab moves to the next tab on a left swipe and back on a right swipe', () => {
  const order = ['a', 'b', 'c'] as const;
  assert.equal(swipeTargetTab('b', -120, 10, order), 'c');
  assert.equal(swipeTargetTab('b', 120, -10, order), 'a');
  assert.equal(swipeTargetTab('a', 120, 0, order), null);
  assert.equal(swipeTargetTab('c', -120, 0, order), null);
});

test('swipeTargetTab ignores short, diagonal and unknown-tab gestures', () => {
  const order = ['a', 'b', 'c'] as const;
  assert.equal(swipeTargetTab('b', -40, 0, order), null);
  assert.equal(swipeTargetTab('b', -100, 80, order), null);
  assert.equal(swipeTargetTab('x' as 'a', -120, 0, order), null);
});

test('minutesUntilTime counts to today, or to tomorrow once the time has passed', () => {
  const now = new Date(2026, 11, 23, 22, 42);
  assert.equal(minutesUntilTime('22:42', now), 0);
  assert.equal(minutesUntilTime('23:00', now), 18);
  assert.equal(minutesUntilTime('06:30', now), 7 * 60 + 48);
  assert.equal(minutesUntilTime('22:41', now), 24 * 60 - 1);
  assert.equal(minutesUntilTime('7:00', now), null);
});

test('describeCountdown reads naturally', () => {
  assert.equal(describeCountdown(0), 'now');
  assert.equal(describeCountdown(1), 'in 1 min');
  assert.equal(describeCountdown(59), 'in 59 min');
  assert.equal(describeCountdown(60), 'in 1 h');
  assert.equal(describeCountdown(125), 'in 2 h 5 min');
  assert.equal(describeCountdown(-5), 'now');
});

test('cooldownSecondsLeft rounds up and ends at zero', () => {
  assert.equal(cooldownSecondsLeft(null, 5000, 30000), 0);
  assert.equal(cooldownSecondsLeft(1000, 1000, 30000), 30);
  assert.equal(cooldownSecondsLeft(1000, 1500, 30000), 30);
  assert.equal(cooldownSecondsLeft(1000, 30500, 30000), 1);
  assert.equal(cooldownSecondsLeft(1000, 31000, 30000), 0);
  assert.equal(cooldownSecondsLeft(1000, 99000, 30000), 0);
});

test('restoreAtIndex puts an item back in place and clamps the index', () => {
  assert.deepEqual(restoreAtIndex(['a', 'c'], 'b', 1), ['a', 'b', 'c']);
  assert.deepEqual(restoreAtIndex(['a', 'b'], 'c', 99), ['a', 'b', 'c']);
  assert.deepEqual(restoreAtIndex(['b'], 'a', -3), ['a', 'b']);
  assert.deepEqual(restoreAtIndex([], 'a', 0), ['a']);
});

test('restoreSortedByTime keeps alarms ordered and does not change the input', () => {
  const list = [{ time: '06:00' }, { time: '09:00' }];
  const next = restoreSortedByTime(list, { time: '07:30' });
  assert.deepEqual(next.map((a) => a.time), ['06:00', '07:30', '09:00']);
  assert.equal(list.length, 2);
});

test('authErrorMessage has a specific text for rate limiting and a safe default', () => {
  assert.match(authErrorMessage('rate_limited'), /Too many sign-in attempts/);
  assert.match(authErrorMessage('denied'), /cancelled/);
  assert.equal(authErrorMessage('something_new'), authErrorMessage('failed'));
});

test('readBriefingFallback accepts the server fallback and ignores anything else', () => {
  assert.deepEqual(
    readBriefingFallback({ error: 'x', fallback: { summaryLine: ' Next: Standup at 09:00. ', voiceScript: 'Hello' } }),
    { summaryLine: 'Next: Standup at 09:00.', voiceScript: 'Hello' },
  );
  assert.equal(readBriefingFallback({ fallback: { summaryLine: '   ' } }), null);
  assert.equal(readBriefingFallback({ fallback: 'text' }), null);
  assert.equal(readBriefingFallback(null), null);
  assert.equal(readBriefingFallback({}), null);
  assert.equal(readBriefingFallback({ fallback: { summaryLine: 'ok' } })?.voiceScript, '');
});
