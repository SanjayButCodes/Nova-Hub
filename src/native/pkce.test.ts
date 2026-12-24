import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PKCE_MAX_AGE_MS,
  base64UrlEncode,
  challengeFromVerifier,
  generateVerifier,
  isPendingFresh,
  parsePending,
} from './pkce';

const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';

test('base64url has no padding and uses the URL alphabet', () => {
  assert.equal(base64UrlEncode(new Uint8Array([0xfb, 0xff, 0xfe])), '-__-');
  assert.equal(base64UrlEncode(new Uint8Array([1])), 'AQ');
  assert.equal(base64UrlEncode(new Uint8Array([])), '');
});

test('the RFC 7636 test vector gives the published challenge', async () => {
  assert.equal(await challengeFromVerifier(VERIFIER), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('generated verifiers are 43 URL-safe characters and differ', () => {
  const a = generateVerifier();
  const b = generateVerifier();
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a, b);
});

test('a generated verifier makes a 43-character challenge', async () => {
  assert.match(await challengeFromVerifier(generateVerifier()), /^[A-Za-z0-9_-]{43}$/);
});

test('missing crypto gives a clear error', async () => {
  await assert.rejects(challengeFromVerifier(VERIFIER, {} as SubtleCrypto), /secure/i);
  assert.throws(() => generateVerifier({} as Crypto), /random/i);
});

test('parsePending accepts only a well-formed entry', () => {
  assert.deepEqual(parsePending(JSON.stringify({ verifier: VERIFIER, at: 5, extra: 1 })), { verifier: VERIFIER, at: 5 });
  assert.equal(parsePending(null), null);
  assert.equal(parsePending(''), null);
  assert.equal(parsePending('not json'), null);
  assert.equal(parsePending('null'), null);
  assert.equal(parsePending(JSON.stringify({ verifier: 1, at: 5 })), null);
  assert.equal(parsePending(JSON.stringify({ verifier: VERIFIER })), null);
});

test('an entry is fresh for under ten minutes', () => {
  const at = 1_000_000;
  const entry = { verifier: VERIFIER, at };
  assert.equal(isPendingFresh(entry, at), true);
  assert.equal(isPendingFresh(entry, at + PKCE_MAX_AGE_MS - 1), true);
  assert.equal(isPendingFresh(entry, at + PKCE_MAX_AGE_MS), false);
  assert.equal(isPendingFresh(entry, at - 1), false);
  assert.equal(isPendingFresh(null, at), false);
  assert.equal(isPendingFresh({ verifier: 'short', at }, at), false);
  assert.equal(isPendingFresh({ verifier: VERIFIER, at: Number.NaN }, at), false);
});
