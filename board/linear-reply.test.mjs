// docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, site, write, read, wave, onOrch } from './board-fixture.mjs';

const linear = { by: 'Ann', link: 'https://linear.app/acme/issue/ENG-10#comment-c1', issue: 'ENG-10' };
const message = (id, text, extra = {}) => ({ id, ts: `2026-12-05T10:0${id.at(-1)}:00Z`, kind: 'item-message', data: { key: 'w/A1', text, ...extra } });
function linearBoard({ a1 = {} } = {}) {
  write(at('waves', 'w', 'wave.json'), { ...wave(), repo: 'o/r', items: [{ id: 'A1', title: 'feat: one', ticket: 'ENG-10', ...a1 }, { id: 'T-3', title: 'feat: three', ticket: 'ENG-30' }] });
  write(site('orch', 'board.json'), { title: 'Orch', items: 'waves', tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'P' } });
  write(site('orch', 'data', 'events.jsonl'), [message('l1', 'kickflip, why?', { sendId: 'linear:c1', linear }), message('b2', 'From the board')].map((e) => `${JSON.stringify(e)}\n`).join(''));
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

test('a reply to a Linear comment leaves the board, so it cites no task key', async () => {
  linearBoard();
  assert.match((await say('l1', 'As T-3 did.')).err, /^the text leaves the board, where a task key means nothing/);
  assert.deepEqual(queued(), {});
});

test("a reply by task key is refused while a Linear comment waits, naming it, since it would not reach Linear", async () => {
  linearBoard();
  assert.match((await onOrch('reply', 'w/A1', '--text', 'Done.')).err, /name the one you answer with reply <id>: l1 \(Linear · Ann\)/);
});

test('a Done task posts nothing to Linear', async () => {
  linearBoard({ a1: { lane: 'done', phase: 'closed' } });
  assert.equal((await say('l1', 'Closed it.')).code, 0);
  assert.deepEqual(queued(), {});
});
