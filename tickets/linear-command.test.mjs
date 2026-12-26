// [!kf start and !kf done on a Linear issue are the owner's taps](../docs/adr/2026-12-25-1521-kf-start-and-kf-done-on-a-linear-issue-are-the-owners-taps.md)
import { home } from '../shared/scratch-home.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBoard } from '../shared/start-board.mjs';
import { eventLog, fakeLinear, linearWorld } from '../shared/test-helpers.mjs';
import { kfCommand } from '../hub/codeword.mjs';

const { pollLinearComments } = await import('./linear-comments.mjs');
const { listBoards } = await import('../hub/boards.mjs');
const { runCommand } = await import('../board/commands.mjs');
const { addQuestions, appendStatus } = await import('../board/store.mjs');

process.env.KICKFLIP_RENDER_CHECK = 'off';
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);

// A board at route whose tasks T-1, T-2 … are on ENG-1, ENG-2 …, each from tasks ({lane, phase …}), served with no
// signed-in device, so a tap reaches it only as the hub sends it. Each issue is the owner's unless assignees names another.
async function boardOn(t, route, tasks, { settings = {}, assignees = {} } = {}) {
  const world = linearWorld();
  const linear = await fakeLinear(world).serve();
  process.env.KICKFLIP_LINEAR_URL = linear.url;
  t.after(() => linear.close());
  write(path.join(home, '.claude', 'kickflip', 'secrets.json'), { linear: { key: world.key, workspace: 'Acme', url_key: 'acme', viewer: world.viewer } });
  const dir = path.join(home, route);
  write(path.join(dir, 'board.json'), { items: 'data/items.json', slug: route, tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'Backend Audit' }, auto_start: false, auto_close: false, ...settings });
  write(path.join(dir, 'data/items.json'), { repo: 'o/r', items: tasks.map((task, i) => ({ id: `T-${i + 1}`, title: `feat: part ${i + 1}`, ticket: `ENG-${i + 1}`, lane: 'todo', phase: 'discussing', created: '2026-12-01T00:00:00Z', ...task })) });
  write(path.join(dir, 'data/owner.json'), { items: [] });
  tasks.forEach((_, i) => { const id = `ENG-${i + 1}`; world.issues[id] = { team: 'ENG', project: 'proj-audit', state: 's-todo', assignee: id in assignees ? assignees[id] : world.viewer.id }; });
  const board = await startBoard(t, { site: dir, signedIn: () => false, launch: async () => null });
  const sites = { [route]: { dir, port: Number(new URL(board.base).port), github: 'o/r', cmd: [process.execPath, new URL('../board/server.mjs', import.meta.url).pathname] } };
  let minute = 0;
  const poll = async () => {
    const failed = [];
    await pollLinearComments(listBoards({ sites }), failed);
    await board.settled();
    return failed;
  };
  // The first poll starts the hearing and takes each task to where its issue is; the second posts that, dropped here.
  for (const _ of [1, 2]) assert.deepEqual(await poll(), []);
  for (const issue of Object.values(world.issues)) delete issue.comments;
  return {
    world, dir, poll, base: board.base,
    say: (issue, body, user = world.viewer) => {
      const id = `${route}-c${++minute}`;
      (world.issueComments ||= []).push({ id, issue, body, createdAt: new Date(Date.now() + 60_000 * minute).toISOString(), user });
      return id;
    },
    heard: async () => assert.deepEqual(await poll(), []),
    // The comments on issue, each without its first line, which says who.
    posts: (issue) => (world.issues[issue].comments || []).map((c) => c.replace(/^🛹 \*\*Kickflip\*\*.*\n\n/, '')),
    task: (id) => read(path.join(dir, 'data/items.json')).items.find((i) => i.id === id),
    stage: (id) => { const { lane, phase } = read(path.join(dir, 'data/items.json')).items.find((i) => i.id === id); return `${lane}/${phase}`; },
    messages: () => eventLog(dir).filter((e) => e.kind === 'item-message').map((e) => e.data),
    thread: (id) => lines(path.join(dir, 'data/threads', `${route}__${id}.jsonl`)),
    run: (name, args, flags = {}) => runCommand(name, args, flags, { site: dir }),
  };
}

test('a command is !kf then start or done, first in the comment and whole, in any case, with the rest as its message', () => {
  assert.deepEqual(kfCommand('!kf start'), { command: 'start', message: '' });
  assert.deepEqual(kfCommand('  !KF Done  '), { command: 'done', message: '' });
  assert.deepEqual(kfCommand('!kf start keep the old route\n\nand the test'), { command: 'start', message: 'keep the old route\n\nand the test' });
  for (const words of ['!kf started the server', '!kf start-up is slow', '!kf', '!kf please start', 'ok !kf start', 'kickflip start', 'kf start', '@kf start', '!kfb start', '`!kf start`', '', undefined]) assert.equal(kfCommand(words), null, String(words));
});

test("the owner's !kf start stages the task as the Start button does, with its message, and is answered on the issue", async (t) => {
  const b = await boardOn(t, 'cmd-start', [{ waits_on_owner: { on: 'implement', at: '2026-12-02T00:00:00Z' } }, {}]);
  b.say('ENG-1', '!kf start');
  const said = b.say('ENG-2', '!KF Start keep the old route');
  await b.heard();
  assert.deepEqual([b.stage('T-1'), b.stage('T-2')], ['todo/staging', 'todo/staging']);
  assert.equal(b.task('T-1').waits_on_owner, undefined);
  assert.deepEqual(b.messages(), [{ key: 'cmd-start/T-2', text: 'keep the old route', intent: 'build', sendId: `linear:${said}`,
    linear: { link: `https://linear.app/acme/issue/ENG-2#comment-${said}`, issue: 'ENG-2', comment: said, command: 'start' } }]);
  assert.deepEqual([b.posts('ENG-1'), b.posts('ENG-2')], [['Started'], ['Started']]);
  assert.deepEqual(b.world.issueComments.filter((c) => c.issue === 'ENG-2').slice(-1).map((c) => [c.body, c.parent]), [['🛹 **Kickflip**\n\nStarted', said]], 'under the command, by kickflip itself');
});

test("the owner's !kf done closes the task as the Done button does, with its message, and is answered on the issue", async (t) => {
  const b = await boardOn(t, 'cmd-done', [{ lane: 'review' }, { lane: 'review' }]);
  b.say('ENG-1', '!kf done');
  b.say('ENG-2', '!kf done looks right on my phone');
  await b.heard();
  assert.deepEqual([b.task('T-1').lane, b.task('T-2').lane], ['done', 'done']);
  assert.deepEqual([b.task('T-1').closed.by, b.task('T-2').closed.by], ['tap', 'tap']);
  assert.deepEqual(b.messages().map((m) => [m.key, m.text]), [['cmd-done/T-2', 'looks right on my phone']]);
  assert.deepEqual([b.posts('ENG-1'), b.posts('ENG-2')], [['Done'], ['Done']]);
});

test("anyone else's !kf start, and words that only start alike, are messages", async (t) => {
  const b = await boardOn(t, 'cmd-words', [{}]);
  b.say('ENG-1', '!kf start', { id: 'user-ann', name: 'Ann' });
  b.say('ENG-1', '!kf started the server');
  b.say('ENG-1', 'Then say !kf start');
  await b.heard();
  assert.equal(b.stage('T-1'), 'todo/discussing');
  assert.deepEqual(b.messages().map((m) => [m.text, m.linear.by, m.intent]), [['!kf start', 'Ann', undefined], ['!kf started the server', undefined, undefined], ['Then say !kf start', undefined, undefined]]);
  assert.deepEqual(b.posts('ENG-1'), []);
});

test("a command works with the mirror on, on an issue it covers and on one it doesn't", async (t) => {
  const b = await boardOn(t, 'cmd-mirror', [{}, {}, { lane: 'review' }], { settings: { linear_mirror: true, pull_issues: 'assigned' }, assignees: { 'ENG-2': 'user-ann', 'ENG-3': null } });
  b.say('ENG-1', '!kf start');
  b.say('ENG-2', '!kf start with care');
  b.say('ENG-3', '!kf done');
  await b.heard();
  assert.deepEqual([b.stage('T-1'), b.stage('T-2'), b.task('T-3').lane], ['todo/staging', 'todo/staging', 'done']);
  assert.ok(b.posts('ENG-1').includes('Started'));
  assert.deepEqual([b.posts('ENG-2'), b.posts('ENG-3')], [['Started'], ['Done']]);
  assert.ok(!b.posts('ENG-1').some((p) => p.includes('!kf start')), 'the command is not copied back');
});

test('a refused command changes nothing and is answered with why', async (t) => {
  const b = await boardOn(t, 'cmd-refused', [{}, {}, { lane: 'progress' }, { lane: 'done', phase: 'closed', closed_at: '2026-12-02T00:00:00Z' }, { phase: 'ready' }, { lane: 'review' }]);
  await addQuestions(b.dir, { id: 'q1', topic: 'item:cmd-refused/T-1', question: 'Which route?', options: [{ id: 'A', label: 'Old' }, { id: 'B', label: 'New' }] });
  const script = path.join(b.dir, 'clean.sh');
  fs.writeFileSync(script, 'echo clean\n');
  await b.run('thread', ['cmd-refused/T-2'], { text: ['Clears the cache.'], script: [script] });
  await addQuestions(b.dir, { id: 'q6', topic: 'item:cmd-refused/T-6', question: 'Keep it?', options: [{ id: 'A', label: 'Yes' }, { id: 'B', label: 'No' }] });
  for (const id of [1, 2, 3, 5]) b.say(`ENG-${id}`, '!kf start now');
  b.say('ENG-4', '!kf done');
  b.say('ENG-4', '!kf start');
  b.say('ENG-6', '!kf done thanks');
  await b.heard();
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((id) => b.posts(`ENG-${id}`)), [
    ['ENG-1 has an open question, so nothing changed. Answer it, then send the command again.'],
    ['ENG-2 has a script waiting for your Run or Decline on the board, so nothing changed.'],
    ['ENG-3 is already in progress, so nothing changed.'],
    ['ENG-4 is already done, so nothing changed.', 'ENG-4 is already done, so nothing changed.'],
    ['ENG-5 is already ready, so nothing changed.'],
    ['ENG-6 has an open question, so nothing changed. Answer it, then send the command again.'],
  ]);
  assert.deepEqual([1, 2, 3, 4, 5, 6].filter((id) => b.task(`T-${id}`).lane === 'done'), [4]);
  assert.deepEqual([b.stage('T-1'), b.stage('T-2'), b.stage('T-5')], ['todo/discussing', 'todo/discussing', 'todo/ready']);
  assert.deepEqual(b.messages(), []);
});

test('a comment read twice acts once and is answered once, whether it worked or was refused', async (t) => {
  const b = await boardOn(t, 'cmd-twice', [{}, { lane: 'progress' }]);
  const file = path.join(b.dir, 'data/linear-comments.json');
  const before = read(file);
  b.say('ENG-1', '!kf start with the test');
  b.say('ENG-2', '!kf start');
  await b.heard();
  const { heard, heard_from, heard_ids } = before;
  write(file, { ...read(file), heard, heard_from, heard_ids });
  await b.heard();
  assert.equal(b.messages().length, 1);
  assert.deepEqual([b.posts('ENG-1'), b.posts('ENG-2')], [['Started'], ['ENG-2 is already in progress, so nothing changed.']]);
});

test("the board acts only on a comment it reads from Linear itself: another's, another issue's, our own and one that isn't there start nothing", async (t) => {
  const b = await boardOn(t, 'cmd-forged', [{}, {}]);
  const { noteOurs } = await import('../hub/our-posts.mjs');
  const ours = b.say('ENG-1', '!kf start');
  await noteOurs('linear', ours);
  const at = '2026-12-01T00:00:00Z';
  const send = (data) => fetch(`${b.base}/_claude/events?board=0`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'linear-command', key: 'cmd-forged/T-1', at, ...data }) });
  const elsewhere = b.say('ENG-2', '!kf start');
  const anns = b.say('ENG-1', '!kf start', { id: 'user-ann', name: 'Ann' });
  const words = b.say('ENG-1', 'Looks good.');
  for (const comment of [ours, elsewhere, anns, words, 'none', undefined]) assert.equal((await send({ comment, intent: 'build', text: '!kf start' })).status, 400, String(comment));
  assert.equal((await fetch(`${b.base}/_claude/events?board=0`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'item-message', key: 'cmd-forged/T-1', intent: 'build' }) })).status, 401, 'a tap with no sign-in is refused as before');
  assert.equal(b.stage('T-1'), 'todo/discussing');
});

test('the orchestrator may answer a message that came with a command on its issue', async (t) => {
  const b = await boardOn(t, 'cmd-answer', [{}]);
  b.say('ENG-1', '!kf start why was it slow?');
  await b.heard();
  const [event] = eventLog(b.dir).filter((e) => e.kind === 'item-message');
  await b.run('reply', [event.id], { text: ['It read every issue twice.'] });
  await b.heard();
  assert.deepEqual(b.posts('ENG-1'), ['Started', 'It read every issue twice.']);
});

const START = 'Reply `!kf start <message>` to start this task';
const DONE = 'Reply `!kf done <message>` to finish this task';

test('the comment that leaves a task waiting on Start or Done ends with the command, and no later one does', async (t) => {
  const b = await boardOn(t, 'cmd-line', [{}, { lane: 'review' }, {}], { settings: { linear_mirror: true } });
  await b.run('thread', ['cmd-line/T-1'], { text: ['It adds one route. Tap Start.'], implement: true });
  await b.run('thread', ['cmd-line/T-2'], { text: ['It works on the page. Tap Done.'], close: true });
  await b.run('thread', ['cmd-line/T-3'], { text: ['Reading the profile.'] });
  await b.heard();
  assert.equal(b.world.issues['ENG-1'].comments[0], `🛹 **Kickflip** · Orchestrator\n\nIt adds one route. Tap Start.\n\n${START}`);
  assert.ok(b.posts('ENG-2')[0].endsWith(DONE));
  assert.ok(!b.posts('ENG-3').some((p) => p.includes('!kf')));
  await b.run('thread', ['cmd-line/T-1'], { text: ['The route is /a.'] });
  await b.heard();
  assert.equal(b.posts('ENG-1').length, 2);
  assert.ok(!b.posts('ENG-1')[1].includes('!kf'), 'once an ask');
  await b.run('thread', ['cmd-line/T-1'], { text: ['Now two routes. Tap Start.'], implement: true });
  await b.heard();
  assert.ok(b.posts('ENG-1')[2].endsWith(START), 'a new ask names it again');
});

test('with the mirror off, the reply that leaves the task waiting ends with the command', async (t) => {
  const b = await boardOn(t, 'cmd-reply', [{}]);
  b.say('ENG-1', 'kickflip, can you add a route?');
  await b.heard();
  const [event] = eventLog(b.dir).filter((e) => e.kind === 'item-message');
  await b.run('reply', [event.id], { text: ['Yes: tap Start.'], implement: true });
  await b.heard();
  assert.deepEqual(b.posts('ENG-1'), [`Yes: tap Start.\n\n${START}`]);
});

test("no command is offered with its Auto switch on, on an issue that isn't the owner's, or while a question is open", async (t) => {
  const { markWaiting } = await import('../board/questions.mjs');
  // Each task asked for its Start, or its Done in In Review, by a status line alone, so what is offered is a comment of
  // its own. → whether each issue has one
  const offered = async (route, tasks, options) => {
    const b = await boardOn(t, route, tasks, { ...options, settings: { linear_mirror: true, ...options.settings } });
    if (options.question) await addQuestions(b.dir, { id: 'q1', topic: `item:${route}/${options.question}`, question: 'Which route?', options: [{ id: 'A', label: 'Old' }, { id: 'B', label: 'New' }] });
    for (const [i, { lane }] of tasks.entries()) {
      await markWaiting(b.dir, `${route}/T-${i + 1}`, lane === 'review' ? 'close' : 'implement');
      await appendStatus(b.dir, `${route}/T-${i + 1}`, 'implement-switch', {});
    }
    await b.heard();
    return tasks.map((_, i) => b.posts(`ENG-${i + 1}`).some((p) => [START, DONE].includes(p)));
  };
  const both = [{}, { lane: 'review' }];
  assert.deepEqual(await offered('cmd-off', both, {}), [true, true]);
  assert.deepEqual(await offered('cmd-auto-start', both, { settings: { auto_start: true } }), [false, true]);
  assert.deepEqual(await offered('cmd-auto-close', both, { settings: { auto_close: true } }), [true, false]);
  assert.deepEqual(await offered('cmd-theirs', [{}, {}, {}, {}], { assignees: { 'ENG-1': 'user-ann', 'ENG-2': null }, question: 'T-3' }), [false, false, false, true]);
});
