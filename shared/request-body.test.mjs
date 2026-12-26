import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readText, TOO_LONG } from './request-body.mjs';

test('an emoji or accent cut in two between chunks arrives whole', async () => {
  const text = 'café 😀 cafe\u0301';
  const bytes = Buffer.from(text);
  for (let cut = 0; cut <= bytes.length; cut++) {
    async function* body() { yield bytes.subarray(0, cut); yield bytes.subarray(cut); }
    assert.equal(await readText(body(), 100), text, `cut after byte ${cut}`);
  }
});

test('a body past the limit is read to its end, then refused', async () => {
  let ended = false;
  async function* body() { for (let i = 0; i < 5; i++) yield Buffer.from('abcd'); ended = true; }
  await assert.rejects(readText(body(), 6), { status: 413, message: TOO_LONG });
  assert.ok(ended, 'the rest was read');
  assert.equal(await readText(body(), 20), 'abcd'.repeat(5));
});
