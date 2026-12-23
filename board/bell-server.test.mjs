// [A bell pushes one summary each time its task goes idle](../docs/adr/2026-12-23-1015-a-bell-pushes-one-summary-each-time-its-task-goes-idle.md):
// a board with an orchestrator the hub can start, whose summary each bell's push waits for.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBoard } from '../shared/start-board.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { runCommand } from './commands.mjs';

const site = path.join(home, 'site');
const data = (...p) => path.join(site, 'data', ...p);
const web = (...p) => path.join(home, '.claude', 'kickflip', ...p);
const write = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const calls = path.join(home, 'push-calls.jsonl');
const flag = (call, name) => call[call.indexOf(`--${name}`) + 1];
const pushes = () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
  .map((c) => [flag(c, 'kind'), flag(c, 'title'), flag(c, 'body')]);
const waits = () => read(data('orchestrator-waits.json')).waits.map((w) => [w.key, w.kind]);
const woken = () => eventLog(site, 'waits-history.jsonl').filter((e) => e.kind === 'orchestrator-waits').flatMap((e) => e.data.opened).filter((w) => w.kind === 'summary').map((w) => w.key);
const stored = (id) => read(data('items.json')).items.find((i) => i.id === id);
const landed = (id, more = {}) => ({ id, title: 'Ring the bell', lane: 'done', bell: true, closed_at: new Date().toISOString(), landed_sha: 'abc1234', ...more });

async function start(t) {
  fs.rmSync(site, { recursive: true, force: true });
  fs.rmSync(calls, { force: true });
  write(path.join(site, 'board.json'), { title: 'T', items: 'data/items.json', slug: 't' });
  write(data('owner.json'), { items: [] });
  write(data('items.json'), { items: [] });
  write(web('manifest.json'), { sites: { site: { dir: site, port: 1, cmd: [process.execPath, fileURLToPath(new URL('server.mjs', import.meta.url)), site], title: 'T', owner: { session: 's1', repo: home } } } });
  fs.writeFileSync(path.join(home, 'push-stub.mjs'), `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(process.argv.slice(3)) + '\\n'); console.log('sent');`);
  process.env.KICKFLIP_PUSH_CMD = JSON.stringify([process.execPath, path.join(home, 'push-stub.mjs'), 'push']);
  t.after(() => { fs.rmSync(web(), { recursive: true, force: true }); delete process.env.KICKFLIP_PUSH_CMD; });
  const board = await startBoard(t, { site });
  await board.settled();
  const put = async (items) => { write(data('items.json'), { items }); board.changed(data('items.json')); await board.settled(); };
  return { ...board, put, heard: async () => { board.changed(); await board.settled(); } };
}

test('a land with no summary wakes the orchestrator once, and its summary is the one push', async (t) => {
  const { put, heard } = await start(t);
  await put([{ id: 'WB', title: 'Ring the bell', lane: 'progress', bell: true, remind_when: 'done' }]);
  await put([landed('WB', { remind_when: 'done' })]);
  assert.deepEqual([waits(), woken(), pushes()], [[['t/WB', 'summary']], ['t/WB'], []]);
  await heard();
  assert.deepEqual([woken(), pushes()], [['t/WB'], []], 'once, and its reminder waits for the bell too');
  await runCommand('item summary', ['t/WB'], { text: ['Nothing to do. The bell rings once now.'] }, { site });
  await heard();
  assert.deepEqual(pushes(), [['bell', 'WB landed', 'Nothing to do. The bell rings once now.']]);
  assert.deepEqual(waits(), []);
  const { bell, bell_summary: summary, remind_when: when } = stored('WB');
  assert.deepEqual([bell, summary, when], [undefined, undefined, undefined], 'Done ends the bell, its summary and the reminder');
  await heard();
  assert.equal(pushes().length, 1);
});

test('a summary given with the line that leaves the task to the owner pushes with no wake', async (t) => {
  const { put, heard } = await start(t);
  await put([{ id: 'WC', title: 'Pick a sound', lane: 'todo', phase: 'discussing', created: '2026-12-23T08:00:00.000Z', bell: true }]);
  await runCommand('thread', ['t/WC'], { text: ['The plan is written.'], implement: true, summary: ['Tap Start. The plan is written.'] }, { site });
  await heard();
  assert.deepEqual(pushes(), [['bell', 'WC: Tap Start', 'Tap Start. The plan is written.']]);
  assert.deepEqual([waits(), woken()], [[], []]);
});

test('a start of the orchestrator that never came back sends the plain words the push was waiting to replace', async (t) => {
  const { put, heard } = await start(t);
  await put([{ id: 'WD', title: 'Ring the bell', lane: 'progress', bell: true }]);
  await put([landed('WD')]);
  assert.deepEqual(pushes(), []);
  write(web('resume-state.json'), { site: { down_since: '2026-12-23T08:00:00.000Z', lost_at: '2026-12-23T08:05:00.000Z' } });
  await heard();
  assert.deepEqual([pushes(), waits()], [[['bell', 'WD landed', 'Ring the bell']], []]);
});
