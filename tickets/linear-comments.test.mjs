// docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeGh, writeUser } from '../shared/fake-gh.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { eventLog, fakeLinear, linearWorld, unreadable } from '../shared/test-helpers.mjs';

const home = tempDir('linear-comments-');
process.env.HOME = home;
process.env.PATH = `${fakeGh(home)}:${process.env.PATH}`;
writeUser(home, { login: 'owner' });
const { pollLinearComments } = await import('./linear-comments.mjs');
const { listBoards } = await import('../hub/boards.mjs');
const { runCommand } = await import('../board/commands.mjs');
process.env.KICKFLIP_RENDER_CHECK = 'off';
const { isOurs } = await import('../hub/our-posts.mjs');
const { linearClient } = await import('./linear.mjs');

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse) : []);

// A Linear world with boards on it, each {route, items, project?, mirror?, pull?}: project the board's Linear project by
// name, Backend Audit by default, mirror its Mirror Linear issues, and pull its Pull in issues.
async function linearBoards(t, boards) {
  const world = linearWorld();
  const linear = fakeLinear(world);
  const server = await linear.serve();
  process.env.KICKFLIP_LINEAR_URL = server.url;
  write(path.join(home, '.claude', 'kickflip', 'secrets.json'), { linear: { key: world.key, workspace: 'Acme', url_key: 'acme', viewer: world.viewer } });
  t.after(() => server.close());
  const sites = {};
  for (const { route, items, project = 'Backend Audit', mirror, pull } of boards) {
    const dir = path.join(home, route);
    write(path.join(dir, 'board.json'), { items: 'data/items.json', slug: route, tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project }, ...(mirror === undefined ? {} : { linear_mirror: mirror }), ...(pull ? { pull_issues: pull } : {}) });
    write(path.join(dir, 'data/items.json'), { repo: 'o/r', items });
    sites[route] = { dir, port: 1, github: 'o/r', cmd: [process.execPath, new URL('../board/server.mjs', import.meta.url).pathname] };
  }
  const manifest = { sites };
  let minute = 0;
  return {
    world, linear, manifest,
    // A comment on issue a minute after the last, by user ({id, name}, null for an integration's).
    say: (issue, body, user = { id: 'user-ann', name: 'Ann' }) => {
      const id = `c${(world.issueComments ||= []).length + 1}`;
      world.issueComments.push({ id, issue, body, createdAt: new Date(Date.now() + 60_000 * ++minute).toISOString(), user });
      return id;
    },
    poll: async () => { const failed = []; await pollLinearComments(listBoards(manifest), failed); return { failed }; },
    open: (id, over = {}) => { world.issues[id] = { team: 'ENG', project: 'proj-audit', state: 's-todo', assignee: null, ...over }; },
    thread: (key) => lines(path.join(home, key.split('/')[0], 'data/threads', `${key.replace('/', '__')}.jsonl`)),
    woken: (route) => eventLog(path.join(home, route)).filter((e) => e.kind === 'item-message'),
  };
}

async function linearBoard(t, route, items, { mirror, pull } = /** @type {{ mirror?: boolean, pull?: string }} */ ({})) {
  const b = await linearBoards(t, [{ route, items, mirror, pull }]);
  return { ...b, dir: path.join(home, route), woken: () => b.woken(route) };
}

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test("a board whose own file can't be read hears nothing and keeps its mark while another board hears; its next poll hears it once", async (t) => {
  const b = await linearBoards(t, [
    { route: 'lin-shut', items: [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'todo' }] },
    { route: 'lin-open', items: [{ id: 'T-1', title: 'feat: two', ticket: 'ENG-2', lane: 'todo' }] },
  ]);
  for (const id of ['ENG-1', 'ENG-2']) b.open(id);
  await b.poll();
  const marks = path.join(home, 'lin-shut', 'data', 'linear-comments.json');
  assert.ok(fs.existsSync(marks));
  b.say('ENG-1', 'kickflip, any news?');
  b.say('ENG-2', 'kickflip, and here?');
  const { failed } = await unreadable(marks, () => b.poll());
  assert.match(failed.join('\n'), /^lin-shut: linear-comments\.json can't be read, so its part of this check waits for the next: EACCES/);
  assert.deepEqual([b.woken('lin-shut').length, b.woken('lin-open').length], [0, 1]);
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual([b.woken('lin-shut').length, b.woken('lin-open').length], [1, 1]);
});

// docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md
test("a person's comment on a board's own Linear issue wakes the orchestrator on its task, kickflip or not; the owner's without it under their name", async (t) => {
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
  const seen = b.say('ENG-1', 'Seen it on Safari too.');
  const note = b.say('ENG-2', 'Note to self: check the logs.', me);
  const mine = b.say('ENG-2', 'Kickflip, build this next.', me);
  b.say('ENG-1', 'A bot saw it.', null);
  b.say('ENG-3', 'kickflip, other project');
  b.say('ENG-4', 'kickflip, a Done task');
  b.say('ENG-5', 'kickflip, no task');
  assert.deepEqual((await b.poll()).failed, []);

  const url = (issue, id) => `https://linear.app/acme/issue/${issue}#comment-${id}`;
  assert.deepEqual(b.woken().map((e) => e.data), [
    { key: 'lin-hear/T-1', text: '@kickflip can you look at the crash?', sendId: `linear:${asked}`, linear: { by: 'Ann', link: url('ENG-1', asked), issue: 'ENG-1', comment: asked } },
    { key: 'lin-hear/T-1', text: 'Seen it on Safari too.', sendId: `linear:${seen}`, linear: { by: 'Ann', link: url('ENG-1', seen), issue: 'ENG-1', comment: seen } },
    { key: 'lin-hear/T-2', text: 'Note to self: check the logs.', sendId: `linear:${note}`, linear: { by: 'Love', link: url('ENG-2', note), issue: 'ENG-2', comment: note } },
    { key: 'lin-hear/T-2', text: 'Kickflip, build this next.', sendId: `linear:${mine}`, linear: { link: url('ENG-2', mine), issue: 'ENG-2', comment: mine } },
  ], "every person's comment wakes; the owner's naming kickflip is their word, with no by, and their other comments read under their name");
  const said = (key) => b.thread(key).map(({ who, text, via, link }) => ({ who, text, via, link: link.replace(/.*#comment-/, '') }));
  assert.deepEqual(said('lin-hear/T-1'), [{ who: 'Linear', text: 'A bot saw it.', via: 'linear', link: 'c6' }], "an integration's comment is a line that wakes no one");
  assert.deepEqual(said('lin-hear/T-2'), [], 'nothing else lands as a line');
  for (const key of ['lin-hear/T-3', 'lin-hear/T-4']) assert.deepEqual(b.thread(key), [], `${key}: another project's issue and a Done task's are never heard`);

  await b.poll();
  assert.equal(b.woken().length, 4, 'heard once');
  assert.equal(b.thread('lin-hear/T-1').length, 1);
});

// [A landed task that still waits on you counts as open everywhere](../docs/adr/2027-01-01-1656-a-landed-task-that-still-waits-on-you-counts-as-open-everywhere.md)
test("a comment on a landed task's Linear issue wakes the orchestrator while the task waits on the owner", async (t) => {
  const b = await linearBoard(t, 'lin-landed', [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'done', owner_step: 'Try it on the phone' }]);
  b.open('ENG-1');
  await b.poll();
  b.say('ENG-1', 'Is it out?');
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual(b.woken().map((e) => e.data.key), ['lin-landed/T-1']);
});

test("the orchestrator's reply to a woken Linear comment posts back under it once, saying who; a board line stays on the board", async (t) => {
  const b = await linearBoard(t, 'lin-reply', [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'todo' }]);
  b.open('ENG-1');
  await b.poll();
  const asked = b.say('ENG-1', 'kickflip, why is it slow?');
  await b.poll();
  const [woken] = b.woken();
  await runCommand('thread', ['lin-reply/T-1'], { text: ['Reading the profile.'] }, { site: b.dir });
  await b.poll();
  assert.deepEqual(b.world.issues['ENG-1'].comments ?? [], [], 'a thread line posts nothing');
  await runCommand('reply', [woken.id], { text: ['The poll reads every issue twice, kickflip says.'] }, { site: b.dir });
  b.world.now = new Date(Date.now() + 3_600_000).toISOString();
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual(b.world.issues['ENG-1'].comments, ['🛹 **Kickflip** · Orchestrator\n\nThe poll reads every issue twice, kickflip says.']);
  assert.equal(b.world.issueComments.at(-1).parent, asked);
  assert.deepEqual((await b.poll()).failed, []);
  assert.equal(b.world.issues['ENG-1'].comments.length, 1, 'posted once');
  assert.deepEqual([b.woken().length, b.thread('lin-reply/T-1').filter((m) => m.via === 'linear')], [1, []], 'the posted reply, though it names kickflip, is not heard back');
  assert.ok(isOurs({ place: 'linear', id: b.world.issueComments.at(-1).id }), 'it stays noted once read back, for every other listener');
});

// [One hub-wide record of our own posts](../docs/adr/2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md)
const prOpened = async () => {
  const { commentTicket } = await import('./tickets.mjs');
  const source = { source: 'linear', workspace: 'acme', team: 'ENG', project: 'Backend Audit' };
  const line = await commentTicket(source, { ticket: 'ENG-1' }, { lead: 'PR opened', title: 'feat: one', url: 'https://github.com/o/r/pull/3' });
  assert.equal(line.kind, 'ticket-commented');
};

test("the board's own PR-opened comment on a Linear issue is not heard back as the owner's message", async (t) => {
  const b = await linearBoard(t, 'lin-pr', [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'progress' }]);
  b.open('ENG-1');
  await b.poll();
  b.world.now = new Date(Date.now() + 3_600_000).toISOString();
  await prOpened();
  assert.equal(b.world.issues['ENG-1'].comments.length, 1);
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual([b.woken(), b.thread('lin-pr/T-1')], [[], []]);
});

test('a ticket comment posted while the poll is reading is not heard back either', async (t) => {
  const b = await linearBoard(t, 'lin-pr-mid', [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'progress' }]);
  b.open('ENG-1');
  await b.poll();
  b.world.now = new Date(Date.now() + 3_600_000).toISOString();
  const real = globalThis.fetch;
  let posted = false;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!posted && String(init?.body).includes('comments(first')) {
      posted = true;
      await prOpened();
    }
    return real(url, init);
  });
  assert.deepEqual((await b.poll()).failed, []);
  assert.equal(b.world.issues['ENG-1'].comments.length, 1, 'posted during the poll');
  assert.deepEqual(b.woken(), []);
});

test('a poll that reads a just-posted comment before the post returns passes over it', async (t) => {
  const b = await linearBoard(t, 'lin-early', [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'progress' }]);
  b.open('ENG-1');
  await b.poll();
  b.world.now = new Date(Date.now() + 3_600_000).toISOString();
  const poster = linearClient(b.world.key, {
    fetch: async (url, init) => {
      const answer = await fetch(url, init);
      assert.deepEqual((await b.poll()).failed, []);
      return answer;
    },
  });
  const id = await poster.commentIssue('ENG-1', 'The poll reads twice.');
  assert.equal(b.world.issueComments.at(-1).id, id, 'Linear takes the id we made');
  assert.deepEqual([b.woken(), b.thread('lin-early/T-1')], [[], []]);
});

test("a post that fails after Linear made the comment keeps its id, so it is still not heard as the owner's", async (t) => {
  const b = await linearBoard(t, 'lin-lost', [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'progress' }]);
  b.open('ENG-1');
  await b.poll();
  b.world.now = new Date(Date.now() + 3_600_000).toISOString();
  const poster = linearClient(b.world.key, {
    fetch: async (url, init) => {
      await fetch(url, init);
      throw new Error('timed out');
    },
  });
  await assert.rejects(poster.commentIssue('ENG-1', 'The answer never came back.'), /timed out/);
  assert.equal(b.world.issueComments.length, 1, 'Linear made it');
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual([b.woken(), b.thread('lin-lost/T-1')], [[], []]);
});

// [Every outgoing post of a task goes through one seam](../docs/adr/2026-12-09-0855-every-outgoing-post-of-a-task-goes-through-one-seam.md)
test("a Linear reply that fails writes one red line on its task, not the hub's log; the post that goes clears it and stamps the reply", async (t) => {
  const b = await linearBoard(t, 'lin-fail', [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'todo' }]);
  b.open('ENG-1');
  await b.poll();
  b.say('ENG-1', 'kickflip, why is it slow?');
  await b.poll();
  const [woken] = b.woken();
  await runCommand('reply', [woken.id], { text: ['The poll reads twice.'] }, { site: b.dir });
  b.world.failComments = 'is down';
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual((await b.poll()).failed, []);
  const hub = () => b.thread('lin-fail/T-1').filter((m) => m.kind === 'hub').map((m) => [m.line, m.text]);
  assert.deepEqual(hub(), [['post-failed', "Couldn't post a reply to {ref1} on Linear: Linear: is down"]]);
  delete b.world.failComments;
  b.world.now = new Date(Date.now() + 3_600_000).toISOString();
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual(hub(), [['post-failed', "Couldn't post a reply to {ref1} on Linear: Linear: is down"], ['post-cleared', 'Posted a reply to {ref1} on Linear after it failed']]);
  const { withReply } = await import('../board/snapshot.mjs');
  const { posted } = (await withReply(b.dir, woken)).reply;
  assert.equal(posted.source, 'linear');
  assert.match(posted.link, /^https:\/\/linear\.app\/acme\/issue\/ENG-1#comment-/);
  assert.ok(Date.parse(posted.at) <= Date.now());
});

test("the mirror's failed copy writes one red line on its task and the copy that goes clears it", async (t) => {
  const b = await linearBoard(t, 'lin-mfail', [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'todo' }], { mirror: true });
  b.open('ENG-1');
  await b.poll();
  await runCommand('thread', ['lin-mfail/T-1'], { text: ['Reading the profile.'] }, { site: b.dir });
  b.world.failComments = 'is down';
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual((await b.poll()).failed, []);
  const hub = () => b.thread('lin-mfail/T-1').filter((m) => m.kind === 'hub').map((m) => m.text);
  assert.deepEqual(hub(), ["Couldn't post the thread's new lines to {ref1} on Linear: Linear: is down"]);
  delete b.world.failComments;
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual(hub(), ["Couldn't post the thread's new lines to {ref1} on Linear: Linear: is down", "Posted the thread's new lines to {ref1} on Linear after it failed"]);
  assert.match(b.world.issues['ENG-1'].comments[0], /Reading the profile\./);
});

test("one read hears every Linear board's comments, whatever the board count, each on its own tasks", async (t) => {
  const other = '0b1e7f2a-0000-4000-8000-000000000002';
  const b = await linearBoards(t, [
    { route: 'lin-a', items: [{ id: 'T-1', title: 'feat: a', ticket: 'ENG-1', lane: 'todo' }] },
    { route: 'lin-b', items: [{ id: 'T-1', title: 'feat: b', ticket: 'ENG-2', lane: 'todo' }], project: other },
    { route: 'lin-idle', items: [{ id: 'T-1', title: 'feat: done', ticket: 'ENG-3', lane: 'done' }] },
  ]);
  b.open('ENG-1');
  b.open('ENG-2', { project: other });
  b.open('ENG-3');
  await b.poll();
  b.say('ENG-1', 'kickflip, on a');
  b.say('ENG-2', 'kickflip, on b');
  b.say('ENG-3', 'kickflip, on a Done task');
  const reads = () => b.linear.calls.filter((c) => c.query.includes('comments(first')).length;
  const before = reads();
  assert.deepEqual((await b.poll()).failed, []);
  assert.equal(reads() - before, 1, 'one query for both boards, none for the one with no open Linear task');
  assert.deepEqual([b.woken('lin-a'), b.woken('lin-b'), b.woken('lin-idle')].map((w) => w.map((e) => [e.data.key, e.data.text])),
    [[['lin-a/T-1', 'kickflip, on a']], [['lin-b/T-1', 'kickflip, on b']], []]);
});

test("Mirror Linear issues on: every comment wakes, kickflip named or not, and each new message posts once as a comment of its own", async (t) => {
  const b = await linearBoard(t, 'lin-mirror', [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'todo' }, { id: 'T-2', title: 'feat: two', ticket: 'ENG-2', lane: 'todo' }], { mirror: true });
  b.open('ENG-1');
  b.open('ENG-2');
  await runCommand('thread', ['lin-mirror/T-1'], { text: ['Before the mirror.'] }, { site: b.dir });
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual(b.world.issues['ENG-1'].comments ?? [], [], 'the first poll starts the mirror from now: no backfill');

  b.world.now = new Date(Date.now() + 3_600_000).toISOString();
  const asked = b.say('ENG-1', 'Why is it slow?');
  await runCommand('thread', ['lin-mirror/T-1'], { text: ['Reading the profile.'] }, { site: b.dir });
  await runCommand('thread', ['lin-mirror/T-1'], { text: ['Found it: the poll reads twice.'] }, { site: b.dir });
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual(b.woken().map((e) => [e.data.text, e.data.sendId]), [['Why is it slow?', `linear:${asked}`]], 'a comment without kickflip wakes');
  assert.deepEqual(postedOn(b, 'ENG-1'), ['Reading the profile.', 'Found it: the poll reads twice.'], "the Linear comment's own line left out");
  assert.equal(b.world.issues['ENG-2'].comments, undefined, 'a task with no new line posts nothing');

  b.world.now = new Date(Date.now() + 7_200_000).toISOString();
  const later = b.say('ENG-1', 'And on Safari?');
  assert.deepEqual((await b.poll()).failed, []);
  const [, safari] = b.woken();
  await runCommand('reply', [safari.id], { text: ['Safari too.'] }, { site: b.dir });
  await runCommand('thread', ['lin-mirror/T-1'], { text: ['Fixed.'] }, { site: b.dir });
  assert.equal(JSON.parse(fs.readFileSync(path.join(b.dir, 'data/linear-comments.json'), 'utf8')).replies, undefined, 'no reply queues: the mirror posts it');
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual(postedOn(b, 'ENG-1').slice(2), ['Safari too.', 'Fixed.']);
  assert.deepEqual(b.world.issueComments.slice(-2).map((c) => c.parent), [later, undefined], 'the reply goes under the comment it answers');
  assert.deepEqual((await b.poll()).failed, []);
  assert.equal(b.world.issues['ENG-1'].comments.length, 4, 'each line posts once');
  assert.equal(b.woken().length, 2, 'our mirrored comments are not heard back');

  write(path.join(b.dir, 'board.json'), { items: 'data/items.json', slug: 'lin-mirror', tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'Backend Audit' }, linear_mirror: false });
  await runCommand('thread', ['lin-mirror/T-1'], { text: ['While off.'] }, { site: b.dir });
  assert.deepEqual((await b.poll()).failed, []);
  write(path.join(b.dir, 'board.json'), { items: 'data/items.json', slug: 'lin-mirror', tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'Backend Audit' }, linear_mirror: true });
  assert.deepEqual((await b.poll()).failed, []);
  assert.equal(b.world.issues['ENG-1'].comments.length, 4, 'turned off then on, the lines written while off never post');
});

// [A builder's question and its answer are status lines](../docs/adr/2026-12-23-1840-a-builders-question-and-its-answer-are-status-lines.md)
test("the mirror posts neither a builder's question nor its answer, which are status lines", async (t) => {
  const b = await linearBoard(t, 'lin-asks', [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'todo' }], { mirror: true });
  b.open('ENG-1');
  await b.poll();
  const file = path.join(b.dir, 'data/threads/lin-asks__T-1.jsonl');
  const ts = new Date(Date.now() + 1000).toISOString();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [
    { ts, who: 'Claude Opus builder', kind: 'builder-ask', ask: 'ask1', text: 'Stay orange?' },
    { ts, who: 'claude', kind: 'builder-answer', ask: 'ask1', text: 'Go quiet.' },
    { ts, who: 'claude', kind: 'builder-answer', ask: 'ask2', deferred: true, text: 'Which colour?' },
  ].map((line) => `${JSON.stringify(line)}\n`).join(''));
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual(postedOn(b, 'ENG-1'), []);
});

// [The Linear comment poll reads an overlap behind its mark](../docs/adr/2026-12-16-1115-the-linear-comment-poll-reads-an-overlap-behind-its-mark.md)
// A comment on ENG-1 created offset ms from at, as Linear shows it once it is readable.
function readable(b, id, at, offset = 0) {
  b.world.issueComments.push({ id, issue: 'ENG-1', body: id, createdAt: new Date(Date.parse(at) + offset).toISOString(), user: { id: 'user-ann', name: 'Ann' } });
}

test('more comments than a page in one beat are all heard, each once', async (t) => {
  const b = await linearBoard(t, 'lin-pages', [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'todo' }]);
  b.open('ENG-1');
  await b.poll();
  const ids = Array.from({ length: 230 }, (_, i) => b.say('ENG-1', `comment ${i}`));
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual(b.woken().map((e) => e.data.sendId), ids.map((id) => `linear:${id}`), 'every page, oldest first');
  await b.poll();
  assert.equal(b.woken().length, ids.length);
});

test("a comment at the mark's millisecond, or readable only after a newer one was heard, is heard, each once", async (t) => {
  const b = await linearBoard(t, 'lin-late', [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'todo' }]);
  b.open('ENG-1');
  await b.poll();
  b.say('ENG-1', 'first');
  await b.poll();
  const { createdAt } = b.world.issueComments[0];
  readable(b, 'same-ms', createdAt);
  assert.deepEqual((await b.poll()).failed, []);
  readable(b, 'late', createdAt, -5_000);
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual(b.woken().map((e) => e.data.text), ['first', 'same-ms', 'late']);
});

test('a comment from just before the first read, or before a mark kept with no heard ids, is never heard', async (t) => {
  const b = await linearBoard(t, 'lin-start', [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'todo' }]);
  b.open('ENG-1');
  b.world.issueComments = [];
  const now = new Date().toISOString();
  readable(b, 'before', now, -1_000);
  await b.poll();
  await b.poll();
  assert.deepEqual(b.woken(), [], 'hearing starts from now');

  const mark = new Date(Date.now() + 3_600_000).toISOString();
  write(path.join(b.dir, 'data/linear-comments.json'), { heard: mark });
  readable(b, 'at-old-mark', mark);
  readable(b, 'after-old-mark', mark, 1_000);
  await b.poll();
  await b.poll();
  assert.deepEqual(b.woken().map((e) => e.data.text), ['after-old-mark']);
});

test("a thread line at the mirror cursor's millisecond, or written behind it, is copied, each line once", async (t) => {
  const b = await linearBoard(t, 'lin-mms', [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'todo' }], { mirror: true });
  b.open('ENG-1');
  await b.poll();
  const start = new Date(Date.now() + 3_600_000).toISOString();
  const line = (text, offset) => fs.appendFileSync(path.join(b.dir, 'data/threads/lin-mms__T-1.jsonl'), JSON.stringify({ ts: new Date(Date.parse(start) + offset).toISOString(), who: 'claude', text }) + '\n');
  fs.mkdirSync(path.join(b.dir, 'data/threads'), { recursive: true });
  line('First.', 0);
  await b.poll();
  line('Same millisecond.', 0);
  await b.poll();
  line('Written late.', -5_000);
  await b.poll();
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual(postedOn(b, 'ENG-1'), ['First.', 'Same millisecond.', 'Written late.']);
});

// [On Assigned, the mirror posts only to the owner's issues](../docs/adr/2026-12-25-0739-on-assigned-the-mirror-posts-only-to-the-owners-issues.md)
const tasksOn = (...tickets) => tickets.map((ticket, i) => ({ id: `T-${i + 1}`, title: `feat: ${ticket}`, ticket, lane: 'progress' }));
const writeLine = (b, key, text) => runCommand('thread', [key], { text: [text] }, { site: b.dir });
// The orchestrator's comments posted on issue, each without the first line that says so.
const postedOn = (b, issue) => (b.world.issues[issue].comments ?? []).map((c) => c.replace('🛹 **Kickflip** · Orchestrator\n\n', ''));

for (const [pull, mirrored] of Object.entries({ assigned: ['ENG-1'], all: ['ENG-1', 'ENG-2', 'ENG-3'], off: ['ENG-1', 'ENG-2', 'ENG-3'] })) {
  test(`with Pull in issues ${pull}, the mirror posts to ${pull === 'assigned' ? "the owner's issue alone" : "every task's issue, whoever it is assigned to"}`, async (t) => {
    const route = `lin-pull-${pull}`;
    const b = await linearBoard(t, route, tasksOn('ENG-1', 'ENG-2', 'ENG-3'), { mirror: true, pull });
    b.open('ENG-1', { assignee: b.world.viewer.id });
    b.open('ENG-2', { assignee: 'user-ann' });
    b.open('ENG-3');
    await b.poll();
    for (const id of ['T-1', 'T-2', 'T-3']) await writeLine(b, `${route}/${id}`, 'Reading the profile.');
    assert.deepEqual((await b.poll()).failed, []);
    assert.deepEqual(['ENG-1', 'ENG-2', 'ENG-3'].filter((id) => postedOn(b, id).length), mirrored);
    assert.deepEqual(postedOn(b, 'ENG-1'), ['Reading the profile.']);
  });
}

test("an issue the mirror doesn't cover is as with it off: a reply to a comment naming kickflip posts back, one naming none is refused, and the owner's comment naming none carries their name", async (t) => {
  const b = await linearBoard(t, 'lin-theirs', tasksOn('ENG-1', 'ENG-2'), { mirror: true, pull: 'assigned' });
  b.open('ENG-1', { assignee: 'user-ann' });
  b.open('ENG-2', { assignee: b.world.viewer.id });
  await b.poll();
  b.say('ENG-1', 'kickflip, why is it slow?');
  b.say('ENG-1', 'Seen on Safari too.', b.world.viewer);
  b.say('ENG-1', 'A bot saw it.', null);
  b.say('ENG-2', 'Check the logs.', b.world.viewer);
  assert.deepEqual((await b.poll()).failed, []);
  const woken = b.woken();
  assert.deepEqual(woken.map((e) => [e.data.text, e.data.linear.by]), [['kickflip, why is it slow?', 'Ann'], ['Seen on Safari too.', 'Love'], ['Check the logs.', undefined]]);
  assert.deepEqual(b.thread('lin-theirs/T-1').map((m) => m.text), ['A bot saw it.'], "an integration's comment is a line that wakes no one");
  await runCommand('reply', [woken[0].id], { text: ['The poll reads twice.'] }, { site: b.dir });
  await assert.rejects(runCommand('reply', [woken[1].id], { text: ['Safari too.'] }, { site: b.dir }), /only for a message that names kickflip/);
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual(postedOn(b, 'ENG-1'), ['The poll reads twice.'], 'the reply alone, once');
});

test('an issue assigned to the owner is mirrored from then on, and one reassigned from them stops', async (t) => {
  const b = await linearBoard(t, 'lin-hands', tasksOn('ENG-1'), { mirror: true, pull: 'assigned' });
  const issue = () => b.world.issues['ENG-1'];
  const lineThenPoll = async (text) => { await writeLine(b, 'lin-hands/T-1', text); assert.deepEqual((await b.poll()).failed, []); };
  b.open('ENG-1', { assignee: 'user-ann' });
  await b.poll();
  await lineThenPoll("While it is Ann's.");
  issue().assignee = b.world.viewer.id;
  await b.poll();
  assert.deepEqual(postedOn(b, 'ENG-1'), [], 'what was written before never posts late');
  await lineThenPoll("While it is the owner's.");
  issue().assignee = null;
  await lineThenPoll("While it is nobody's.");
  issue().assignee = b.world.viewer.id;
  await b.poll();
  await lineThenPoll('Back with the owner.');
  assert.deepEqual(postedOn(b, 'ENG-1'), ["While it is the owner's.", 'Back with the owner.']);
});

test("Pull in issues moving to All mirrors a teammate's issue from then, and moving either way loses no line on the owner's", async (t) => {
  const b = await linearBoard(t, 'lin-moved', tasksOn('ENG-1', 'ENG-2'), { mirror: true, pull: 'assigned' });
  b.open('ENG-1', { assignee: b.world.viewer.id });
  b.open('ENG-2', { assignee: 'user-ann' });
  const onBoth = async (text) => { for (const id of ['T-1', 'T-2']) await writeLine(b, `lin-moved/${id}`, text); };
  const pollOn = async (pull_issues) => {
    const file = path.join(b.dir, 'board.json');
    write(file, { ...JSON.parse(fs.readFileSync(file, 'utf8')), pull_issues });
    assert.deepEqual((await b.poll()).failed, []);
  };
  await b.poll();
  await onBoth('One.');
  await pollOn('all');
  await onBoth('Two.');
  await pollOn('all');
  await onBoth('Three.');
  await pollOn('assigned');
  assert.deepEqual(postedOn(b, 'ENG-1'), ['One.', 'Two.', 'Three.']);
  assert.deepEqual(postedOn(b, 'ENG-2'), ['Two.']);
});

test("while the assignees can't be read, a board on Assigned posts and hears nothing, and the next poll that reads them takes each line and comment once", async (t) => {
  const b = await linearBoard(t, 'lin-unread', tasksOn('ENG-1'), { mirror: true, pull: 'assigned' });
  b.open('ENG-1', { assignee: b.world.viewer.id });
  await b.poll();
  await writeLine(b, 'lin-unread/T-1', 'Reading the profile.');
  b.say('ENG-1', 'Any news?');
  b.world.failStates = 'is down';
  assert.deepEqual((await b.poll()).failed, ["could not read the states and assignees of the boards' Linear tickets (Linear: is down)"]);
  assert.deepEqual([postedOn(b, 'ENG-1'), b.woken()], [[], []]);
  delete b.world.failStates;
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual([postedOn(b, 'ENG-1'), b.woken().map((e) => e.data.text)], [['Reading the profile.'], ['Any news?']]);
});

// docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md
test("the owner's own later comment on a Linear issue clears the recommended reply waiting on a comment there; another's doesn't", async (t) => {
  const rec = { id: 'r1', source: 'linear', at: new Date().toISOString(), url: 'https://linear.app/acme/issue/ENG-1#comment-c1', message: 'l1', issue: 'ENG-1' };
  const b = await linearBoard(t, 'lin-rec', [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'todo', recommends: [rec] }, { id: 'T-2', title: 'feat: two', ticket: 'ENG-2', lane: 'todo', recommends: [{ ...rec, issue: 'ENG-2' }] }]);
  for (const id of ['ENG-1', 'ENG-2']) b.open(id);
  await b.poll();
  const left = () => JSON.parse(fs.readFileSync(path.join(b.dir, 'data/items.json'), 'utf8')).items.map((i) => (i.recommends || []).length);
  b.say('ENG-1', 'Any news?');
  await b.poll();
  assert.deepEqual(left(), [1, 1]);
  b.say('ENG-1', 'Friday.', b.world.viewer);
  assert.deepEqual((await b.poll()).failed, []);
  assert.deepEqual(left(), [0, 1], 'only the issue the owner wrote on');
  assert.deepEqual(b.thread('lin-rec/T-1').filter((l) => l.command).map((l) => l.text), ['Reply to Linear message cleared: you answered there']);
});
