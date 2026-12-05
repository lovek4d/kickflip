// docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeGh, writeUser } from '../shared/fake-gh.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { fakeLinear, linearWorld } from '../shared/test-helpers.mjs';

const home = tempDir('linear-comments-');
process.env.HOME = home;
process.env.PATH = `${fakeGh(home)}:${process.env.PATH}`;
writeUser(home, { login: 'owner' });
const { checkGitHub } = await import('./github.mjs');
const { runCommand } = await import('../board/commands.mjs');
const { githubSignOffLine } = await import('./slack.mjs');
const { namesKickflip } = await import('./codeword.mjs');

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse) : []);

async function linearBoard(t, route, items) {
  const world = linearWorld();
  const linear = fakeLinear(world);
  const server = await linear.serve();
  process.env.KICKFLIP_LINEAR_URL = server.url;
  write(path.join(home, '.claude', 'kickflip', 'secrets.json'), { linear: { key: world.key, workspace: 'Acme', url_key: 'acme', viewer: world.viewer } });
  t.after(() => server.close());
  const dir = path.join(home, route);
  write(path.join(dir, 'board.json'), { items: 'data/items.json', slug: route, tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'Backend Audit' } });
  write(path.join(dir, 'data/items.json'), { repo: 'o/r', items });
  const manifest = { sites: { [route]: { dir, port: 1, github: 'o/r', cmd: [process.execPath, new URL('../board/server.mjs', import.meta.url).pathname] } } };
  let minute = 0;
  return {
    world, dir,
    open: (id, over = {}) => { world.issues[id] = { team: 'ENG', project: 'proj-audit', state: 's-todo', assignee: null, ...over }; },
    // A comment on issue a minute after the last, by user ({id, name}, null for an integration's).
    say: (issue, body, user = { id: 'user-ann', name: 'Ann' }) => {
      const id = `c${(world.issueComments ||= []).length + 1}`;
      world.issueComments.push({ id, issue, body, createdAt: new Date(Date.now() + 60_000 * ++minute).toISOString(), user });
      return id;
    },
    poll: () => checkGitHub({ every: 15, manifest }),
    thread: (key) => lines(path.join(dir, 'data/threads', `${key.replace('/', '__')}.jsonl`)),
    woken: () => lines(path.join(dir, 'data/events.jsonl')).filter((e) => e.kind === 'item-message'),
  };
}

test('the codeword is kickflip as a word, with or without the @, in any case', () => {
  for (const words of ['kickflip, look', 'hey @kickflip', 'Ask KickFlip.', 'line one\n@Kickflip line two']) assert.equal(namesKickflip(words), true, words);
  for (const words of ['kickflips', 'kick flip', '', undefined]) assert.equal(namesKickflip(words), false, String(words));
});

test("a comment on a board's own Linear issue lands on its task's thread; one naming kickflip, the owner's included, wakes the orchestrator", async (t) => {
  const b = await linearBoard(t, 'lin-hear', [
    { id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'todo' },
    { id: 'T-2', title: 'feat: two', ticket: 'ENG-2', lane: 'progress' },
    { id: 'T-3', title: 'feat: other project', ticket: 'ENG-3', lane: 'todo' },
    { id: 'T-4', title: 'feat: done', ticket: 'ENG-4', lane: 'done' },
  ]);
  for (const id of ['ENG-1', 'ENG-2', 'ENG-4', 'ENG-5']) b.open(id);
  b.open('ENG-3', { project: 'proj-other' });
  (b.world.issueComments = []).push({ id: 'c0', issue: 'ENG-1', body: 'kickflip, from before', createdAt: '2026-11-01T00:00:00Z', user: { id: 'user-ann', name: 'Ann' } });
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual([b.woken(), b.thread('lin-hear/T-1')], [[], []], 'the first poll starts from now');

  const me = b.world.viewer;
  const asked = b.say('ENG-1', '@kickflip can you look at the crash?');
  b.say('ENG-1', 'Seen it on Safari too.');
  b.say('ENG-2', 'Note to self: check the logs.', me);
  const mine = b.say('ENG-2', 'Kickflip, build this next.', me);
  b.say('ENG-1', 'A bot saw it.', null);
  b.say('ENG-3', 'kickflip, other project');
  b.say('ENG-4', 'kickflip, a Done task');
  b.say('ENG-5', 'kickflip, no task');
  b.say('ENG-1', `Looking now.\n${githubSignOffLine()}`, me);
  assert.deepEqual((await b.poll()).failed, []);

  const url = (issue, id) => `https://linear.app/acme/issue/${issue}#comment-${id}`;
  assert.deepEqual(b.woken().map((e) => e.data), [
    { key: 'lin-hear/T-1', text: '@kickflip can you look at the crash?', sendId: `linear:${asked}`, linear: { by: 'Ann', link: url('ENG-1', asked), issue: 'ENG-1' } },
    { key: 'lin-hear/T-2', text: 'Kickflip, build this next.', sendId: `linear:${mine}`, linear: { link: url('ENG-2', mine), issue: 'ENG-2' } },
  ], "kickflip by anyone wakes, the owner's own with no by");
  const said = (key) => b.thread(key).map(({ who, text, via, link }) => ({ who, text, via, link: link.replace(/.*#comment-/, '') }));
  assert.deepEqual(said('lin-hear/T-1'), [{ who: 'Ann', text: 'Seen it on Safari too.', via: 'linear', link: 'c3' }, { who: 'Linear', text: 'A bot saw it.', via: 'linear', link: 'c6' }],
    'a comment without kickflip is a line that wakes no one; our own signed reply is not heard');
  assert.deepEqual(said('lin-hear/T-2'), [{ who: 'love', text: 'Note to self: check the logs.', via: 'linear', link: 'c4' }], "the owner's own without kickflip wakes nothing");
  for (const key of ['lin-hear/T-3', 'lin-hear/T-4']) assert.deepEqual(b.thread(key), [], `${key}: another project's issue and a Done task's are never heard`);

  await b.poll();
  assert.equal(b.woken().length, 2, 'heard once');
  assert.equal(b.thread('lin-hear/T-1').length, 2);
});

test("the orchestrator's reply to a woken Linear comment posts back on its issue once, signed; a board line stays on the board", async (t) => {
  const b = await linearBoard(t, 'lin-reply', [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'todo' }]);
  b.open('ENG-1');
  await b.poll();
  b.say('ENG-1', 'kickflip, why is it slow?');
  await b.poll();
  const [woken] = b.woken();
  await runCommand('thread', ['lin-reply/T-1'], { text: ['Reading the profile.'] }, { site: b.dir });
  await b.poll();
  assert.deepEqual(b.world.issues['ENG-1'].comments ?? [], [], 'a thread line posts nothing');
  await runCommand('reply', [woken.id], { text: ['The poll reads every issue twice.'] }, { site: b.dir });
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual(b.world.issues['ENG-1'].comments, [`The poll reads every issue twice.\n${githubSignOffLine()}`]);
  await b.poll();
  assert.equal(b.world.issues['ENG-1'].comments.length, 1, 'posted once, and the posted reply is not heard back');
  assert.equal(b.woken().length, 1);
});
