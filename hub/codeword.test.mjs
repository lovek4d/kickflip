import test from 'node:test';
import assert from 'node:assert/strict';
import { namesKickflip, withoutKickflip } from './codeword.mjs';

const NAMING = ['kickflip, look', 'hey @kickflip', '!kickflip fix it', 'Ask KickFlip.', 'line one\n@Kickflip line two', 'Kickflip', 'KICKFLIP', '@Kickflip', '!kf', '!KF', 'ok !kf please'];
const NOT_NAMING = ['kickflips', 'kick flip', 'kf', '@kf', 'kfc', '!kfc', '', undefined];

test('the codeword is kickflip as a word, whatever punctuation is against it, or !kf, in any case', () => {
  for (const words of NAMING) assert.equal(namesKickflip(words), true, words);
  for (const words of NOT_NAMING) assert.equal(namesKickflip(words), false, String(words));
});

test('a message without its codeword names kickflip no more, and one without a codeword is kept as it is', () => {
  for (const words of NAMING) assert.equal(namesKickflip(withoutKickflip(words)), false, words);
  for (const words of NOT_NAMING) assert.equal(withoutKickflip(words), words || '', String(words));
});

test('dropping the codeword takes the punctuation around it and a greeting before it, and closes up the spaces', () => {
  assert.equal(withoutKickflip('kickflip, look'), 'look');
  assert.equal(withoutKickflip('hey @kickflip'), '');
  assert.equal(withoutKickflip('Hey @KickFlip, the checkout 500s'), 'the checkout 500s');
  assert.equal(withoutKickflip('hi kickflip: fix the basket'), 'fix the basket');
  assert.equal(withoutKickflip('Hello, !kickflip fix it'), 'fix it');
  assert.equal(withoutKickflip('Ask KickFlip.'), 'Ask');
  assert.equal(withoutKickflip('ok !kf please'), 'ok please');
  assert.equal(withoutKickflip('line one\n@Kickflip line two'), 'line one\nline two');
  assert.equal(withoutKickflip('@kickflip https://github.com/acme/shop/pull/12'), 'https://github.com/acme/shop/pull/12');
  assert.equal(withoutKickflip('they said hi to the shop'), 'they said hi to the shop');
});
