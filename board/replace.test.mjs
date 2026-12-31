// [The board lists the older tasks a new one may replace, at filing and each night](../docs/adr/2026-12-25-1640-the-board-lists-the-older-tasks-a-new-one-may-replace.md):
// item add names the open tasks most like the one it files, item replace records which one another task replaces, item
// keep the owner's choice to keep a pair, and triage list prints all of Todo for the overnight triage.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { board, boardWith, lines, question, read, site, write } from './board-fixture.mjs';
import { stampEnv } from './actor.mjs';
import { triageList } from './triage-list.mjs';

const audit = (...p) => site('audit', ...p);
const items = () => read(audit('data', 'items.json')).items;
const item = (id) => items().find((i) => i.id === id);
const thread = (id) => { const file = audit('data', 'threads', `audit__${id}.jsonl`); return fs.existsSync(file) ? lines(file) : []; };
const said = (id) => thread(id).filter((m) => !m.kind && !m.command).map((m) => m.text);
const cli = async (...args) => {
  const r = await board(...args, '--site', 'audit');
  assert.deepEqual([r.code, r.err], [0, ''], args.join(' '));
  return r.out;
};
const switchOn = () => write(audit('board.json'), { ...read(audit('board.json')), auto_close: true });
const notes = (words) => `# T\n\n## Original task\n${words}\n\n## Orchestrator triage\n\n## Working notes\nzebra quagga okapi\n`;
const task = (id, title, extra = {}) => ({ id, title, lane: 'todo', phase: 'backlog', created: '2026-12-01T10:00:00.000Z', ...extra });
const LANDED = { lane: 'done', phase: undefined, landed_sha: 'a'.repeat(40) };

beforeEach(() => {
  write(audit('data', 'items.json'), { repo: 'o/r', items: [
    task('OLD', 'fix(board): sheets hide behind the keyboard', { plan: 'old.md' }),
    task('NEW', 'feat(board): the viewport shrinks on iPhone', { plan: 'new.md', created: '2026-12-20T10:00:00.000Z' }),
    task('FAR', 'chore(release): publish the changelog'),
  ] });
  write(audit('data', 'old.md'), notes('The iPhone keyboard covers the sheet, so its viewport should shrink.'));
  write(audit('data', 'new.md'), notes('Typing on an iPhone: the keyboard covers the sheet.'));
});

const add = (title, words) => cli('item', 'add', 'audit', '--phase', 'discussing', '--text', 'First.', '--parent', 'audit/FAR', '--title', title, '--notes', words);

test('item add names the open tasks most like the new one, and none when nothing is close', async () => {
  const out = await add('fix(board): typing covers sheets', 'The iPhone keyboard hides a sheet.');
  const key = /added as (\S+)/.exec(out)[1];
  assert.match(out, new RegExp(`\\nOpen tasks most like it: .*audit/OLD "fix\\(board\\): sheets hide behind the keyboard".*\\. Fold ${key} into an unstarted one of the same feature or fix, or one it makes unnecessary into ${key}: .* item replace <dropped> --with <kept> --text "<why>"\\. Else say why ${key} stands alone\\.`));
  assert.doesNotMatch(await add('perf(hub): cache avatars', 'Slack pictures download twice.'), /most like it/);
});

const replace = (...flags) => cli('item', 'replace', 'audit/OLD', '--with', 'audit/NEW', '--text', 'the page now makes room.', ...flags);
const LINE = 'Replaced by NEW "feat(board): the viewport shrinks on iPhone": the page now makes room.';

test('with Auto close off, item replace links the two, says what replaced the task and why, and lights its Done, out of ready', async () => {
  const file = read(audit('data', 'items.json'));
  Object.assign(file.items[0], { phase: 'ready', ready_at: '2026-12-02T10:00:00.000Z' });
  write(audit('data', 'items.json'), file);
  assert.match(await replace(), /^OLD: replaced by NEW, waiting for the owner's Done$/m);
  assert.deepEqual(item('NEW').related, ['audit/OLD']);
  const old = item('OLD');
  assert.deepEqual([old.lane, old.phase, old.ready_at, old.waits_on_owner.on], ['todo', 'backlog', undefined, 'close']);
  assert.deepEqual(said('OLD'), [LINE]);
});

test('with Auto close on, item replace closes the task with that line, and leaves open one the switch may not close', async () => {
  switchOn();
  assert.match(await replace(), /^OLD: replaced by NEW, closed as Done$/m);
  assert.deepEqual([item('OLD').lane, said('OLD')], ['done', [LINE]]);
  assert.ok(thread('OLD').some((m) => m.line === 'switch-closed'), 'its thread names the switch');

  const file = read(audit('data', 'items.json'));
  file.items.push(task('STEP', 'fix(board): a step', { owner_step: 'Look at it' }));
  write(audit('data', 'items.json'), file);
  assert.match(await cli('item', 'replace', 'audit/STEP', '--with', 'audit/NEW', '--text', 'same work.'), /waiting for the owner's Done \(STEP waits on the owner's step "Look at it"/);
  assert.deepEqual([item('STEP').lane, item('STEP').waits_on_owner.on], ['todo', 'close']);
});

test('item replace refuses a task with an open question, one already Done, itself, and any agent but the orchestrator, and writes nothing', async () => {
  const refused = async (words, args = ['audit/OLD', '--with', 'audit/NEW'], env = {}) => {
    const before = JSON.stringify([items(), thread('OLD'), thread('NEW')]);
    const r = await boardWith(['item', 'replace', ...args, '--text', 'x', '--site', 'audit'], env);
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, words);
    assert.equal(JSON.stringify([items(), thread('OLD'), thread('NEW')]), before);
  };
  await refused(/names the other task/, ['audit/OLD', '--with', 'audit/OLD']);
  await refused(/no item "GONE"/, ['audit/OLD', '--with', 'audit/GONE']);
  await refused(/only the orchestrator/, undefined, stampEnv('planner', { key: 'audit/NEW', agent: 'grill', label: 'Grill planner' }));
  switchOn();
  write(audit('data', 'owner.json'), { topics: [], items: [question('q1', { topic: 'item:audit/OLD' })] });
  await refused(/open question q1/);
  write(audit('data', 'owner.json'), { topics: [], items: [] });
  await replace();
  await refused(/already Done/);
});

test('a task archived since can be named as what replaced one, in the line alone', async () => {
  write(audit('data', 'done-archive.json'), { cards: [{ key: 'audit/GONE', file: 'audit', closed_at: '2026-12-21T10:00:00.000Z', item: task('GONE', 'feat(board): it landed', LANDED) }] });
  await cli('item', 'replace', 'audit/OLD', '--with', 'audit/GONE', '--text', 'landed.');
  assert.deepEqual([said('OLD'), item('OLD').related], [['Replaced by GONE "feat(board): it landed": landed.'], undefined]);
});

test('triage list prints every Todo task once with its state, tags and parent, the open tasks like it, and what landed since it was filed', async () => {
  const file = read(audit('data', 'items.json'));
  Object.assign(file.items[0], { tags: ['mobile'], parent: 'audit/FAR' });
  file.items.push(
    task('RDY', 'chore: ready one', { phase: 'ready' }),
    task('BLK', 'chore: held one', { deps: ['FAR'] }),
    task('NIGHT', 'chore(board): overnight triage 2026-12-25', { triage: true }),
    task('RUN', 'fix(board): sheets and the iPhone keyboard', { lane: 'progress', phase: undefined }),
    task('LIVE', 'fix(board): the iPhone keyboard covers sheets', { ...LANDED, closed_at: '2026-12-10T10:00:00.000Z' }),
    task('NOTHING', 'fix(board): the iPhone keyboard hides sheets', { lane: 'done', phase: undefined, closed_at: '2026-12-10T10:00:00.000Z' }),
  );
  write(audit('data', 'items.json'), file);
  const archived = (id, closed_at) => ({ key: `audit/${id}`, file: 'audit', closed_at, item: task(id, 'fix(board): sheets behind the iPhone keyboard', { ...LANDED, closed_at }) });
  write(audit('data', 'done-archive.json'), { cards: [archived('KEPT', '2026-12-11T10:00:00.000Z'), archived('BEFORE', '2026-11-11T10:00:00.000Z')] });
  const out = await triageList(audit(), new Date('2026-12-25T12:00:00.000Z'));
  const of = (id) => { const at = out.findIndex((l) => l.startsWith(`audit/${id} `)); const rest = out.slice(at + 1); return [out[at], ...rest.slice(0, rest.findIndex((l) => !l.startsWith('  ')))]; };
  assert.deepEqual(out.filter((l) => l.startsWith('audit/')).map((l) => l.split(' ')[0]).sort(), ['BLK', 'FAR', 'NEW', 'OLD', 'RDY'].map((id) => `audit/${id}`));
  assert.match(out[0], /^Todo holds 5 tasks\. /);
  const [line, like, landed] = of('OLD');
  assert.equal(line, 'audit/OLD "fix(board): sheets hide behind the keyboard" · backlog · filed 24d ago · mobile · from audit/FAR');
  assert.match(like, /^ {2}like (?=.*audit\/NEW)(?=.*audit\/RUN)/);
  assert.match(landed, /^ {2}landed since: (?=.*audit\/LIVE "fix\(board\): the iPhone keyboard covers sheets" 12\/10)(?=.*audit\/KEPT ".*" 12\/11)/);
  assert.doesNotMatch(out.join('\n'), /audit\/(NOTHING|BEFORE|NIGHT)/);
  assert.match(of('RDY')[0], / · ready · /);
  assert.match(of('BLK')[0], / · backlog, blocked · /);
});

test('a pair the owner kept is marked on both tasks with its date, alike or not, and keeping it again renews the date', async () => {
  for (const other of ['audit/NEW', 'audit/FAR', 'audit/FAR']) await cli('item', 'keep', 'audit/OLD', '--with', other);
  assert.deepEqual(item('OLD').kept_with.map((k) => k.key), ['audit/NEW', 'audit/FAR']);
  const now = new Date();
  const out = await cli('triage', 'list');
  const mark = `(kept ${now.getMonth() + 1}/${now.getDate()})`;
  for (const pair of [`audit/NEW ${mark}`, `audit/FAR ${mark}`, `audit/OLD ${mark}`]) assert.ok(out.includes(pair), `${pair} in ${out}`);
  assert.equal(out.split(`audit/OLD ${mark}`).length, 3, 'OLD is marked under both');
});
