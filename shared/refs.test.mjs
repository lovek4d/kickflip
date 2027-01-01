import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillRefs, isRef, longForm, parseRef, refLink, refsFault, refUrl, ticketRef } from './refs.mjs';

test('a ref is a checked {type, project, id}, written long as owner/repo#N or TEAM-N, opening its own page', () => {
  const pr = parseRef('{"type":"pr","project":"lovek4d/kickflip","id":1478}');
  const issue = parseRef({ type: 'issue', project: 'lovek4d/kickflip', id: 1285 });
  const ticket = parseRef('{"type":"linear","project":"ENG","id":123}');
  assert.deepEqual(pr, { type: 'pr', project: 'lovek4d/kickflip', id: 1478 });
  assert.deepEqual([pr, issue, ticket].map(longForm), ['lovek4d/kickflip#1478', 'lovek4d/kickflip#1285', 'ENG-123']);
  assert.deepEqual([pr, issue, ticket].map((r) => refUrl(r)), ['https://github.com/lovek4d/kickflip/pull/1478', 'https://github.com/lovek4d/kickflip/issues/1285', null]);
  assert.equal(refUrl(ticket, { linear: 'acme' }), 'https://linear.app/acme/issue/ENG-123');
  assert.deepEqual([pr, ticket].map(refLink), ['[lovek4d/kickflip#1478](https://github.com/lovek4d/kickflip/pull/1478)', 'ENG-123']);
  for (const [bad, why] of [
    ['#12', /takes a JSON object/],
    ['[1]', /takes a JSON object/],
    ['{"type":"commit","project":"a/b","id":1}', /type is "pr", "issue", "linear", not "commit"/],
    ['{"type":"pr","project":"kickflip","id":1}', /owner\/repo, such as/],
    ['{"type":"linear","project":"eng","id":1}', /team key/],
    ['{"type":"issue","project":"a/b","id":"12"}', /whole number from 1/],
    ['{"type":"issue","project":"a/b","id":0}', /whole number from 1/],
    ['{"type":"pr","project":"a/b","id":1,"url":"x"}', /not url/],
  ]) assert.throws(() => parseRef(bad), why, bad);
});

test('words and their refs agree: each {refN} has its ref, each ref a place, and no PR or issue is written bare', () => {
  const pr = parseRef({ type: 'pr', project: 'lovek4d/kickflip', id: 12 });
  const issue = parseRef({ type: 'issue', project: 'lovek4d/other', id: 7 });
  assert.equal(refsFault(['Landed {ref1}, closing {ref2}.', undefined], [pr, issue]), null);
  assert.equal(refsFault(['T-123 and ENG-45 stay as written'], []), null);
  assert.match(refsFault(['inline `#12`'], []), /pass #12 as --ref/);
  assert.equal(refsFault(['```\ngit log: fix (#1496)\n```\nsee https://x.dev/page#12 and &#38;'], []), null);
  // A number of six digits is longer than any PR's, and a colour's letters end no number.
  assert.equal(refsFault(['Between (panel #141416, line #2a2a2e), or #232323'], []), null);
  assert.match(refsFault(['Fixed in #99999'], []), /pass #99999 as --ref/);
  assert.match(refsFault(['{ref1} and {ref3}'], [pr]), /^\{ref3\} has no --ref: 1 --ref was given/);
  assert.match(refsFault(['{ref1}'], [pr, issue]), /^--ref 2 \(lovek4d\/other#7\) is placed nowhere: write \{ref2\}/);
  const fault = refsFault(['Fixed in #12, see kickflip#3 and lovek4d/other#7 after {ref1}'], [pr]);
  assert.match(fault, /the words name PRs or issues bare/);
  assert.match(fault, /#12 as --ref '\{"type":"pr","project":"owner\/repo","id":12\}' \("issue" for an issue\) with \{ref2\} in its place/);
  assert.match(fault, /kickflip#3 as --ref '\{"type":"pr","project":"owner\/repo","id":3\}'.*\{ref3\}/);
  assert.match(fault, /lovek4d\/other#7 as --ref '\{"type":"pr","project":"lovek4d\/other","id":7\}'.*\{ref4\}/);
  assert.equal(fillRefs('Landed {ref1}, closing {ref2}; {ref3} stays', [pr, issue]), 'Landed lovek4d/kickflip#12, closing lovek4d/other#7; {ref3} stays');
  assert.equal(fillRefs('see {ref1}', [issue], refLink), 'see [lovek4d/other#7](https://github.com/lovek4d/other/issues/7)');
});

test("a card's stored ticket is a ref: #N an issue in the card's repo, TEAM-N a Linear ticket; with no repo a #N names none", () => {
  assert.deepEqual(ticketRef('#1502', 'lovek4d/kickflip'), { type: 'issue', project: 'lovek4d/kickflip', id: 1502 });
  assert.deepEqual(ticketRef('ENG-12', 'lovek4d/kickflip'), { type: 'linear', project: 'ENG', id: 12 });
  assert.deepEqual(ticketRef('ENG-12', null), { type: 'linear', project: 'ENG', id: 12 });
  assert.equal(ticketRef('#1502', null), null);
  assert.equal(ticketRef(null, 'lovek4d/kickflip'), null);
  assert.equal(isRef({ type: 'pr', project: 'a/b', id: 1 }), true);
  assert.equal(isRef('a/b#1'), false);
  assert.equal(isRef(null), false);
});
