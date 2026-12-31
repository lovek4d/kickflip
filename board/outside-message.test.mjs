// [One outside-message shape for Slack, Linear and GitHub issue messages](../docs/adr/2026-12-09-0244-one-outside-message-shape.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outsideOf } from './domain.mjs';
import { respondLabel } from './owner-action.mjs';
import { board, addEvents } from './board-fixture.mjs';

const message = (data) => ({ id: 'e1', kind: 'item-message', data: { key: 'items/T-1', text: 'kickflip, why?', ...data } });

test('a message from Slack, Linear or a GitHub issue reads as one outside shape; a board message as none', () => {
  const thread = { channel: 'C1', thread_ts: '1.0' };
  assert.deepEqual(outsideOf(message({ slack: { by: 'Bob', link: 'https://s/1', thread } })), { source: 'slack', link: 'https://s/1', by: 'Bob', thread });
  assert.deepEqual(outsideOf(message({ slack: { link: 'https://s/2', thread } })), { source: 'slack', link: 'https://s/2', thread }, "the owner's own carries no by");
  assert.deepEqual(outsideOf(message({ linear: { by: 'Ann', link: 'https://l/1', issue: 'ENG-1' } })), { source: 'linear', link: 'https://l/1', by: 'Ann', issue: 'ENG-1' });
  assert.deepEqual(outsideOf(message({ github: { by: 'ann', link: 'https://g/1', issue: 'o/r#10' } })), { source: 'github', link: 'https://g/1', by: 'ann', issue: 'o/r#10' });
  assert.equal(outsideOf(message({})), null);
});

test('an ask a Slack @kickflip filed reads as a Slack message in its thread; any other ask as none', () => {
  const ask = (routed) => ({ id: 'a1', kind: 'ask', data: { text: 'the export 500s', routed } });
  const slack = { channel: 'D2', thread_ts: '2.0', ts: '2.0', reacted: 'eyes' };
  assert.deepEqual(outsideOf(ask({ via: 'slack', by: 'Bob', link: 'https://s/a', slack })), { source: 'slack', link: 'https://s/a', by: 'Bob', thread: { channel: 'D2', thread_ts: '2.0' } });
  assert.equal(outsideOf(ask({ via: 'slack', by: 'Bob' })), null, 'routed from Slack with no thread to answer in');
  assert.equal(outsideOf(ask({ via: 'board' })), null);
  assert.equal(outsideOf({ id: 'a2', kind: 'ask', data: { text: 'owner ask' } }), null);
});

test("each source's recommended reply names it", () => {
  assert.deepEqual(['slack', 'linear', 'github'].map((source) => respondLabel({ source })), ['Reply to Slack message', 'Reply to Linear message', 'Reply to GitHub message']);
});

test('item thread names who wrote each message: the owner as love, anyone else by name and where', async () => {
  const at = (second) => `2026-11-19T10:00:0${second}Z`;
  const said = (id, second, data) => ({ id, ts: at(second), kind: 'item-message', data: { key: 'w/A1', ...data } });
  const link = 'https://example.test/c';
  addEvents(
    said('m1', 1, { text: 'Mine' }),
    said('m2', 2, { text: 'From Slack', slack: { by: 'Bob', link, thread: { channel: 'C1', thread_ts: '1.0' } } }),
    said('m3', 3, { text: 'From GitHub', github: { by: 'octocat', link, issue: 'o/r#10' } }),
    said('m4', 4, { text: 'My own on GitHub', github: { link, issue: 'o/r#10' } }),
  );
  const r = await board('item', 'thread', 'w/A1', '--site', 'orch');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.out.trim().split('\n').map((l) => l.replace(/^\S+ /, '')),
    ['love (m1): Mine', 'Bob on Slack: From Slack', 'octocat on GitHub: From GitHub', 'love (m4): My own on GitHub']);
});
