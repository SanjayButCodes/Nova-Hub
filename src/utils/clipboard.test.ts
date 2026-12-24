import test from 'node:test';
import assert from 'node:assert/strict';
import { copyText } from './clipboard';

test('uses the async clipboard when it works', async () => {
  const written: string[] = [];
  let legacyCalls = 0;
  const ok = await copyText('abc', {
    clipboard: { writeText: async (t) => void written.push(t) },
    legacyCopy: () => {
      legacyCalls++;
      return true;
    },
  });
  assert.equal(ok, true);
  assert.deepEqual(written, ['abc']);
  assert.equal(legacyCalls, 0);
});

test('falls back to the legacy copy when the async clipboard rejects', async () => {
  const copied: string[] = [];
  const ok = await copyText('tok', {
    clipboard: {
      writeText: async () => {
        throw new Error('NotAllowedError');
      },
    },
    legacyCopy: (t) => {
      copied.push(t);
      return true;
    },
  });
  assert.equal(ok, true);
  assert.deepEqual(copied, ['tok']);
});

test('falls back when the async clipboard is missing', async () => {
  const ok = await copyText('x', { clipboard: undefined, legacyCopy: () => true });
  assert.equal(ok, true);
});

test('reports failure instead of throwing when every method fails', async () => {
  assert.equal(await copyText('x', { clipboard: null, legacyCopy: () => false }), false);
  assert.equal(
    await copyText('x', {
      clipboard: {
        writeText: async () => {
          throw new Error('no');
        },
      },
      legacyCopy: () => {
        throw new Error('boom');
      },
    }),
    false,
  );
  assert.equal(await copyText('x', {}), false);
});
