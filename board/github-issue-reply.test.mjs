// [GitHub issues join the ticket feed](../docs/adr/2026-12-09-0152-github-issues-join-the-ticket-feed.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, site, write, read, wave, onOrch } from './board-fixture.mjs';

const github = { by: 'ann', link: 'https://github.com/o/r/issues/10#issuecomment-1', issue: 'o/r#10' };
const message = (id, text, extra = {}) => ({ id, ts: `2026-12-05T10:0${id.at(-1)}:00Z`, kind: 'item-message', data: { key: 'w/A1', text, ...extra } });
function githubBoard({ a1 = {} } = {}) {
  write(at('waves', 'w', 'wave.json'), { ...wave(), repo: 'o/r', items: [{ id: 'A1', title: 'feat: one', ticket: '#10', ...a1 }, { id: 'T-3', title: 'feat: three', ticket: '#30' }] });
  write(site('orch', 'board.json'), { title: 'Orch', items: 'waves', tickets: { source: 'github' } });
  write(site('orch', 'data', 'events.jsonl'), [message('g1', 'kickflip, why?', { sendId: 'github:1', github }), message('b2', 'From the board'), message('g3', 'Why so slow?', { sendId: 'github:3', github })].map((e) => `${JSON.stringify(e)}\n`).join(''));
}
const queued = () => { try { return read(site('orch', 'data', 'github-issues.json')).replies; } catch { return {}; } };
const say = (id, text) => onOrch('reply', id, '--text', text);

test("a reply to a GitHub issue comment naming kickflip queues to post back on its issue; a board message's reply doesn't", async () => {
  githubBoard();
  assert.equal((await say('b2', 'On the board.')).code, 0);
  assert.deepEqual(queued(), {});
  const r = await say('g1', 'Because the poll is slow.');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(queued(), { g1: { key: 'w/A1', issue: 'o/r#10' } });
});

// docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md
test('a reply to a GitHub issue comment naming no kickflip is refused before it queues, and one citing a task key too', async () => {
  githubBoard();
  const r = await say('g3', 'Because the poll is slow.');
  assert.equal(r.code, 1);
  assert.match(r.err, /reply posts words back to GitHub only for a message that names kickflip; ann's names none/);
  assert.match((await say('g1', 'As T-3 did.')).err, /^the text leaves the board, where a task key means nothing/);
  assert.deepEqual(queued(), {});
  assert.match((await onOrch('reply', 'w/A1', '--text', 'Done.')).err, /g1 \(GitHub · ann\), b2 \(board\), g3 \(GitHub · ann\)/);
});
