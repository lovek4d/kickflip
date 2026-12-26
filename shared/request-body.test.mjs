import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readText, TOO_LONG } from './request-body.mjs';

test('a body past the limit is read to its end, then refused', async () => {
  let ended = false;
  async function* body() { for (let i = 0; i < 5; i++) yield Buffer.from('abcd'); ended = true; }
  await assert.rejects(readText(body(), 6), { status: 413, message: TOO_LONG });
  assert.ok(ended, 'the rest was read');
  assert.equal(await readText(body(), 20), 'abcd'.repeat(5));
});
