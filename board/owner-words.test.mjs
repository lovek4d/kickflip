// [An agent names the owner's message by its event id](../docs/adr/2026-12-20-2140-an-agent-names-the-owners-message-by-its-event-id.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { onHome, site } from './board-fixture.mjs';
import { askedGate, ownerMessage, ownerWords, ownerWrote } from './owner-words.mjs';

const orch = () => site('orch');
const add = (...events) => fs.appendFileSync(site('orch', 'data', 'events.jsonl'), events.map((e, i) => `${JSON.stringify({ ts: `2026-12-20T10:00:0${i}.000Z`, ...e })}\n`).join(''));
const SAME = 'Build it';
const message = (id, data = {}) => ({ id, kind: 'item-message', data: { key: 'w/A1', text: SAME, ...data } });
const handoff = { reason: 'x', via: 'handoff', by: 'checkout fix', at: '2026-12-20T10:00:00Z' };

// Every message here holds the same words, so only who the event says wrote it can tell them apart.
const THEIRS = {
  'a teammate on Slack': message('sam', { slack: { by: 'Sam', link: 'https://example.com/m' } }),
  'the orchestrator': message('claude', { who: 'claude' }),
  "a builder's request": { id: 'builder', kind: 'ask', data: { text: SAME, asked: { by: 'builder', key: 'w/A1', ref: 'A1' } } },
  "a session's handoff": { id: 'handoff', kind: 'ask', data: { text: SAME, routed: handoff } },
};
const OWNERS = {
  'a thread message': message('mine'),
  'their own message on Slack': message('slack', { slack: { link: 'https://example.com/m' } }),
  'an ask': { id: 'ask', kind: 'ask', data: { text: SAME } },
  "an answer's note": { id: 'answer', kind: 'owner-answer', data: { id: 'q1', choice: 'a', note: SAME } },
};

test("who wrote a message is read from its event, so the same words count only where the owner's event holds them", async (t) => {
  onHome(t);
  add(...Object.values(THEIRS), ...Object.values(OWNERS));
  for (const [whose, e] of Object.entries(THEIRS)) {
    assert.equal(ownerWrote(e), false, whose);
    await assert.rejects(askedGate(orch(), 'w/A1', e.id), new RegExp(`--asked takes the event id of a message the owner wrote on this board, .*"${e.id}" names none`), whose);
  }
  for (const [what, e] of Object.entries(OWNERS)) {
    assert.equal(ownerWrote(e), true, what);
    assert.equal(await askedGate(orch(), 'w/A1', e.id), SAME, what);
  }
  await assert.rejects(askedGate(orch(), 'w/A1', SAME), /names none/, 'the words themselves name no message');
  await assert.rejects(askedGate(orch(), 'w/A1'), /pass --asked <event id>/);
});

test("an edited ask gives its newest words, by its own id or its edit's", async (t) => {
  onHome(t);
  add({ id: 'k1', kind: 'ask', data: { text: 'Fix the footer' } }, { id: 'k2', kind: 'ask-edited', data: { id: 'k1', text: 'Fix the footer and build it' } });
  for (const id of ['k1', 'k2']) {
    const found = await ownerMessage(orch(), id, '--asked');
    assert.deepEqual([found.event.id, found.text], ['k1', 'Fix the footer and build it']);
  }
});

test('an answer with no note has no words to go on', async (t) => {
  onHome(t);
  add({ id: 'bare', kind: 'owner-answer', data: { id: 'q1', choice: 'a', label: 'Build it' } });
  await assert.rejects(ownerWords(orch(), 'bare', '--confirmed'), /--confirmed: the owner's message bare has no words to go on/);
});
