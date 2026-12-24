import assert from 'node:assert/strict';
import type os from 'node:os';
import test from 'node:test';
import { exchangeCode, fetchUserInfo, WorkspaceError } from './google';
import type { Config } from './config';
import { isHostedUrl, lanAddresses, toAscii, truncateAscii } from './util';
import { fetchWeather, WeatherError } from './weather';

test('toAscii maps common punctuation and letters before dropping the rest', () => {
  const cases: Array<[string, string]> = [
    ['Dad\u2019s \u201Cbig\u201D day', 'Dad\'s "big" day'],
    ['9\u201311 \u2014 lunch', '9-11 - lunch'],
    ['a\u00A0b', 'a b'],
    ['K\u00F8benhavn', 'Kobenhavn'],
    ['\u00D8l', 'Ol'],
    ['Caf\u00E6 \u00C6ble', 'Cafae AEble'],
    ['Stra\u00DFe', 'Strasse'],
    ['\u0141\u00F3d\u017A, \u0142', 'Lodz, l'],
    ['\u0110or\u0111e \u0111', 'Dorde d'],
    ['Wait\u2026', 'Wait...'],
    ['Caf\u00E9 \u2615 & Tea', 'Cafe and Tea'],
    ['\u4F1A\u8BAE', ''],
    ['Meeting \u{1F389}', 'Meeting'],
  ];
  for (const [input, expected] of cases) assert.equal(toAscii(input), expected, input);
  assert.equal(truncateAscii('Dad\u2019s birthday party', 12), 'Dad\'s bir...');
});

function iface(address: string, internal = false, family: 'IPv4' | 'IPv6' = 'IPv4'): os.NetworkInterfaceInfo {
  return { address, family, internal } as os.NetworkInterfaceInfo;
}

test('isHostedUrl tells a public address from localhost and home-network addresses', () => {
  for (const url of ['https://nova.example.com', 'https://example.com', 'http://203.0.113.9:3000']) {
    assert.equal(isHostedUrl(url), true, url);
  }
  for (const url of [
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://192.168.1.20:3000',
    'http://10.0.0.5',
    'http://172.20.1.1',
    'http://nova.local:3000',
    'not a url',
  ]) {
    assert.equal(isHostedUrl(url), false, url);
  }
});

test('lanAddresses puts home ranges first and keeps VPN and bridge addresses last', () => {
  const ifaces = {
    lo0: [iface('127.0.0.1', true)],
    utun3: [iface('100.101.102.103')],
    docker0: [iface('172.17.0.1')],
    en1: [iface('172.20.1.5'), iface('fe80::1', false, 'IPv6')],
    en2: [iface('10.0.0.7')],
    en0: [iface('192.168.1.20')],
    bridge100: [iface('192.168.64.1')],
    ppp0: [iface('81.2.69.142')],
  };
  assert.deepEqual(lanAddresses(ifaces), [
    '192.168.1.20',
    '10.0.0.7',
    '172.20.1.5',
    '81.2.69.142',
    '192.168.64.1',
    '172.17.0.1',
    '100.101.102.103',
  ]);
});

test('lanAddresses keeps the OS order inside one range and works without an argument', () => {
  assert.deepEqual(
    lanAddresses({ a: [iface('192.168.0.9')], b: [iface('192.168.0.3')] }),
    ['192.168.0.9', '192.168.0.3'],
  );
  assert.deepEqual(lanAddresses({ lo0: [iface('127.0.0.1', true)], x: undefined }), []);
  assert.ok(Array.isArray(lanAddresses()));
});

const cfg = {
  appUrl: 'http://localhost',
  googleClientId: 'id',
  googleClientSecret: 'secret',
  google: { tokenUrl: 'http://google.test/token', userInfoUrl: 'http://google.test/userinfo' },
} as unknown as Config;

test('Google token and profile requests carry a timeout and map a hang to WorkspaceError', async () => {
  const signals: Array<AbortSignal | null | undefined> = [];
  const hung: typeof fetch = (_url, init) => {
    signals.push(init?.signal);
    return Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
  };

  await assert.rejects(exchangeCode(cfg, 'code', hung), (err: unknown) => {
    assert.ok(err instanceof WorkspaceError);
    assert.equal(err.status, 502);
    assert.equal(err.code, 'google_auth');
    return true;
  });
  await assert.rejects(fetchUserInfo(cfg, 'token', hung), (err: unknown) => {
    assert.ok(err instanceof WorkspaceError);
    assert.equal(err.status, 502);
    return true;
  });
  assert.equal(signals.length, 2);
  for (const s of signals) assert.ok(s instanceof AbortSignal);
});

test('weather requests carry a timeout and a hang becomes a WeatherError', async () => {
  const signals: Array<AbortSignal | null | undefined> = [];
  const hung: typeof fetch = (_url, init) => {
    signals.push(init?.signal);
    return Promise.reject(new DOMException('timeout', 'TimeoutError'));
  };
  await assert.rejects(fetchWeather({ city: 'Timeout Town' }, hung), (err: unknown) => {
    assert.ok(err instanceof WeatherError);
    assert.equal(err.status, 502);
    return true;
  });
  assert.equal(signals.length, 1);
  assert.ok(signals[0] instanceof AbortSignal);
});
