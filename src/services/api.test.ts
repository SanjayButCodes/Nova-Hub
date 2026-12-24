import test from 'node:test';
import assert from 'node:assert/strict';
import { API_BASE, apiFetch, authHeaders, isSignedOutBody, noteUnauthorized, resolveApiBase } from './api';

test('the web build keeps relative paths', () => {
  assert.equal(resolveApiBase(false, 'https://elsewhere.example'), '');
  assert.equal(API_BASE, '');
});

test('the native build uses the configured server, then the default', () => {
  assert.equal(resolveApiBase(true, 'https://my.server/'), 'https://my.server');
  assert.equal(resolveApiBase(true, ' https://my.server// '), 'https://my.server');
  assert.equal(resolveApiBase(true, ''), 'https://nova-sanjay.duckdns.org');
  assert.equal(resolveApiBase(true, undefined), 'https://nova-sanjay.duckdns.org');
});

test('on the web apiFetch is a plain fetch with no auth header', async () => {
  const original = globalThis.fetch;
  let seen: { url: string; init?: RequestInit } | null = null;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    seen = { url, init };
    return new Response('{}');
  }) as typeof fetch;
  try {
    await apiFetch('/api/state', { method: 'PUT' });
    assert.deepEqual(seen, { url: '/api/state', init: { method: 'PUT' } });
    assert.deepEqual(authHeaders(), {});
  } finally {
    globalThis.fetch = original;
  }
});

test('only a signed_out body counts as the session being over', () => {
  assert.equal(isSignedOutBody({ error: 'Signed out.', code: 'signed_out' }), true);
  assert.equal(isSignedOutBody({ error: 'Nope', code: 'google_token' }), false);
  assert.equal(isSignedOutBody({ error: 'Signed out.' }), false);
  assert.equal(isSignedOutBody(null), false);
  assert.equal(isSignedOutBody('signed_out'), false);
});

test('on the web a 401 never touches a saved token', () => {
  assert.equal(noteUnauthorized('abc', { code: 'signed_out' }), false);
});
