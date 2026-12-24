import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAuthDeepLink, parseOpenDeepLink } from './deepLink';

test('reads the tab from a widget link', () => {
  assert.equal(parseOpenDeepLink('novahub://open/tasks'), 'tasks');
  assert.equal(parseOpenDeepLink('novahub://open/device/'), 'device');
  assert.equal(parseOpenDeepLink('NovaHub://OPEN/Essentials?x=1'), 'essentials');
});

test('ignores widget links with an unknown tab or another host', () => {
  assert.equal(parseOpenDeepLink('novahub://open/nope'), null);
  assert.equal(parseOpenDeepLink('novahub://open'), null);
  assert.equal(parseOpenDeepLink('novahub://auth?code=abc'), null);
  assert.equal(parseOpenDeepLink('https://example.com/open/tasks'), null);
});

test('reads the one-time code', () => {
  assert.deepEqual(parseAuthDeepLink('novahub://auth?code=abc123'), { kind: 'code', code: 'abc123' });
  assert.deepEqual(parseAuthDeepLink('novahub://auth/?code=a%2Bb_c-d'), { kind: 'code', code: 'a+b_c-d' });
  assert.deepEqual(parseAuthDeepLink('NovaHub://AUTH?code=x#frag'), { kind: 'code', code: 'x' });
});

test('reads the missing-scopes warning next to a code', () => {
  assert.deepEqual(parseAuthDeepLink('novahub://auth?code=abc&warning=missing_scopes'), {
    kind: 'code',
    code: 'abc',
    warning: 'missing_scopes',
  });
});

test('reads an error code', () => {
  assert.deepEqual(parseAuthDeepLink('novahub://auth?error=denied'), { kind: 'error', error: 'denied' });
});

test('an error wins over a code', () => {
  assert.deepEqual(parseAuthDeepLink('novahub://auth?code=x&error=state'), { kind: 'error', error: 'state' });
});

test('ignores links that are not a sign-in result', () => {
  assert.equal(parseAuthDeepLink('novahub://auth'), null);
  assert.equal(parseAuthDeepLink('novahub://auth?code='), null);
  assert.equal(parseAuthDeepLink('novahub://other?code=abc'), null);
  assert.equal(parseAuthDeepLink('novahub://authx?code=abc'), null);
  assert.equal(parseAuthDeepLink('https://nova-sanjay.duckdns.org/auth?code=abc'), null);
  assert.equal(parseAuthDeepLink(''), null);
});
