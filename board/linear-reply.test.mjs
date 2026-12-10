// docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, site, write, read, wave, onOrch } from './board-fixture.mjs';

const linear = { by: 'Ann', link: 'https://linear.app/acme/issue/ENG-10#comment-c1', issue: 'ENG-10' };
const message = (id, text, extra = {}) => ({ id, ts: `2026-12-05T10:0${id.at(-1)}:00Z`, kind: 'item-message', data: { key: 'w/A1', text, ...extra } });
function linearBoard({ a1 = {} } = {}) {
  write(at('waves', 'w', 'wave.json'), { ...wave(), repo: 'o/r', items: [{ id: 'A1', title: 'feat: one', ticket: 'ENG-10', ...a1 }, { id: 'T-3', title: 'feat: three', ticket: 'ENG-30' }] });
  write(site('orch', 'board.json'), { title: 'Orch', items: 'waves', tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'P' } });
  write(site('orch', 'data', 'events.jsonl'), [message('l1', 'kickflip, why?', { sendId: 'linear:c1', linear }), message('b2', 'From the board'), message('l3', 'Why so slow?', { sendId: 'linear:c3', linear })].map((e) => `${JSON.stringify(e)}\n`).join(''));
}
const queued = () => { try { return read(site('orch', 'data', 'linear-comments.json')).replies; } catch { return {}; } };
const say = (id, text) => onOrch('reply', id, '--text', text);

test("a reply to a Linear comment queues to post back on its issue; a board message's reply doesn't", async () => {
  linearBoard();
  assert.equal((await say('b2', 'On the board.')).code, 0);
  assert.deepEqual(queued(), {});
  const r = await say('l1', 'Because the poll is slow.');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(queued(), { l1: { key: 'w/A1', issue: 'ENG-10' } });
});

// docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md
test('a reply to a Linear comment naming no kickflip is refused before it queues; with Mirror Linear issues on, the mirror posts it as any line', async () => {
  linearBoard();
  const r = await say('l3', 'Because the poll is slow.');
  assert.equal(r.code, 1);
  assert.match(r.err, /reply posts words back to Linear only for a message that names kickflip; Ann's names none: act on it and answer it with a thread line instead/);
  assert.deepEqual(queued(), {});
  write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), linear_mirror: true });
  assert.equal((await say('l3', 'Because the poll is slow.')).code, 0);
});

test('a reply to a Linear comment leaves the board, so it cites no task key', async () => {
  linearBoard();
  assert.match((await say('l1', 'As T-3 did.')).err, /^the text leaves the board, where a task key means nothing/);
  assert.deepEqual(queued(), {});
});

test("a reply by task key is refused while a Linear comment waits, naming it, since it would not reach Linear", async () => {
  linearBoard();
  assert.match((await onOrch('reply', 'w/A1', '--text', 'Done.')).err, /name the one you answer with reply <id>: l1 \(Linear · Ann\), b2 \(board\), l3 \(Linear · Ann\)/);
});

test("a Done task posts nothing to Linear, so a reply to its comment is refused, naming why", async () => {
  linearBoard({ a1: { lane: 'done', phase: 'closed' } });
  assert.deepEqual(await say('l1', 'Closed it.'), { code: 1, out: '', err: `w/A1 is Done, so a reply to "l1" can't post to its Linear issue: answer the asker there yourself, or the owner's Reopen opens the task to post again\n` });
  assert.deepEqual(queued(), {});
});
