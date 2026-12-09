// [Any session subscribes to a Linear project or ticket](../docs/adr/2026-12-09-0130-any-session-subscribes-to-a-linear-project-or-ticket.md)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';
import { eventLog, fakeLinear, linearWorld } from '../shared/test-helpers.mjs';

const home = tempDir('subscriptions-');
process.env.HOME = home;
const { commentAs, feedFile, forgetGoneSessions, newsLine, readNews, signalNews, subscribe, subscriptionsOf, unsubscribe, waitNews } = await import('./subscriptions.mjs');
const { pollLinearComments } = await import('./linear-comments.mjs');
const { savedClient } = await import('./linear.mjs');
const { listBoards } = await import('../hub/boards.mjs');
const { githubSignOffLine } = await import('../hub/slack.mjs');

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };

// A Linear world served for the hub's key, a Linear board /lin on Backend Audit with task T-1 on ENG-1, and a Web
// project beside it, each with an id as Linear's are, which a subscription stores.
const AUDIT = '00000000-0000-4000-8000-00000000a0d1';
const WEB = '00000000-0000-4000-8000-000000000eb0';
async function world(t) {
  const w = linearWorld();
  w.teams[0].projects = [{ id: AUDIT, name: 'Backend Audit' }, { id: WEB, name: 'Web' }];
  const linear = fakeLinear(w);
  const server = await linear.serve();
  process.env.KICKFLIP_LINEAR_URL = server.url;
  t.after(() => server.close());
  write(path.join(home, '.claude', 'kickflip', 'secrets.json'), { linear: { key: w.key, workspace: 'Acme', url_key: 'acme', viewer: w.viewer } });
  const dir = path.join(home, 'lin');
  write(path.join(dir, 'board.json'), { items: 'data/items.json', slug: 'lin', tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'Backend Audit' } });
  write(path.join(dir, 'data/items.json'), { repo: 'o/r', items: [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'todo' }] });
  const manifest = { sites: { lin: { dir, port: 1, github: 'o/r', cmd: [process.execPath, 'board/server.mjs'] } } };
  const open = (id, project, over = {}) => { w.issues[id] = { team: 'ENG', project, state: 's-todo', assignee: null, createdAt: new Date(Date.now() - 86_400_000).toISOString(), ...over }; };
  open('ENG-1', AUDIT); open('ENG-2', WEB); open('ENG-3', WEB); open('ENG-4', AUDIT);
  let minute = 0;
  const later = () => new Date(Date.now() + 60_000 * ++minute).toISOString();
  return {
    w, linear, client: savedClient(),
    say: (issue, body, user = { id: 'user-ann', name: 'Ann' }) => {
      const id = `c${(w.issueComments ||= []).length + 1}`;
      w.issueComments.push({ id, issue, body, createdAt: later(), user });
      return id;
    },
    file: (id, project, title) => open(id, project, { title, createdAt: later(), creator: 'Bo' }),
    poll: async () => { const failed = []; await pollLinearComments(listBoards(manifest), failed); return failed; },
    woken: () => eventLog(dir).filter((e) => e.kind === 'item-message').map((e) => e.data.text),
  };
}

test('a session follows a ticket or a project, checked with Linear, and drops each; one left with none is forgotten', async (t) => {
  const { client } = await world(t);
  await assert.rejects(subscribe('../x', { ticket: 'ENG-2' }, { linear: client }), /Claude session id/);
  await assert.rejects(subscribe('s-a', { ticket: 'ENG-404' }, { linear: client }), /no ticket ENG-404/);
  await assert.rejects(subscribe('s-a', { team: 'ENG', project: 'Nope' }, { linear: client }), /no open project Nope; its projects are Backend Audit, Web/);
  assert.deepEqual(await subscribe('s-a', { ticket: 'eng-2' }, { linear: client }), [{ ticket: 'ENG-2' }]);
  await subscribe('s-a', { team: 'eng', project: 'backend audit' }, { linear: client });
  assert.deepEqual(await subscribe('s-a', { ticket: 'ENG-2' }, { linear: client }), [{ ticket: 'ENG-2' }, { team: 'ENG', project: AUDIT, name: 'Backend Audit' }], 'once each');
  await assert.rejects(unsubscribe('s-a', { ticket: 'ENG-3' }), /you don't follow ENG-3/);
  assert.deepEqual(await unsubscribe('s-a', { team: 'ENG', project: 'Backend Audit' }), [{ ticket: 'ENG-2' }]);
  assert.deepEqual(await unsubscribe('s-a', { ticket: 'ENG-2' }), []);
  assert.deepEqual(subscriptionsOf('s-a'), []);
  await assert.rejects(unsubscribe('s-a', { ticket: 'ENG-2' }), /you follow nothing/);
});

test("one comments query hears the board and each session; a session's feed gets its tickets' comments and its projects' new tickets, read once", async (t) => {
  const b = await world(t);
  await b.poll();
  await subscribe('s-ticket', { ticket: 'ENG-2' }, { linear: b.client });
  await subscribe('s-project', { team: 'ENG', project: 'Backend Audit' }, { linear: b.client });
  b.say('ENG-1', 'On the board task.');
  const onTwo = b.say('ENG-2', 'kickflip, look at two');
  b.say('ENG-3', 'Nobody follows three.');
  const onFour = b.say('ENG-4', 'In the project, on no task.');
  b.file('ENG-5', AUDIT, 'A new audit issue');
  b.file('ENG-6', WEB, 'A new web issue');
  const before = b.linear.calls.length;
  assert.deepEqual(await b.poll(), []);
  assert.equal(b.linear.calls.slice(before).filter((c) => c.query.includes('comments(first')).length, 1, 'one comments query for the board and both sessions');
  assert.equal(b.linear.calls.slice(before).filter((c) => c.variables.filter?.project).length, 1, 'one new-issues query');
  assert.deepEqual(b.woken(), ['On the board task.'], 'the board hears its task as before');

  assert.deepEqual(readNews('s-ticket').map((e) => newsLine(e)), [`comment ${onTwo} on ENG-2 by Ann`]);
  assert.deepEqual(readNews('s-project').map((e) => newsLine(e)), [
    'comment c1 on ENG-1 by Ann',
    `comment ${onFour} on ENG-4 by Ann`,
    'new ticket ENG-5 by Bo: A new audit issue https://linear.app/acme/issue/ENG-5',
  ]);
  assert.deepEqual(readNews('s-project'), [], 'read once');
  await b.poll();
  assert.deepEqual([readNews('s-ticket'), readNews('s-project')], [[], []], 'heard once');
  assert.match(newsLine({ kind: 'comment', id: 'c9', ticket: 'ENG-2', by: 'Ann', text: 'line one\nline two', url: 'u' }, { words: true }), /^comment c9 on ENG-2 by Ann u\n {2}line one\n {2}line two$/);
});

test('the hook signals each entry once and never one the session already read', async (t) => {
  const b = await world(t);
  await b.poll();
  await subscribe('s-hook', { ticket: 'ENG-2' }, { linear: b.client });
  b.say('ENG-2', 'first');
  await b.poll();
  assert.equal(signalNews('s-hook').length, 1);
  assert.deepEqual(signalNews('s-hook'), [], 'signalled once');
  b.say('ENG-2', 'second');
  await b.poll();
  assert.equal(readNews('s-hook').length, 2, 'a read hands over what was signalled too');
  b.say('ENG-2', 'third');
  await b.poll();
  assert.deepEqual(signalNews('s-hook').map((e) => e.text), ['third'], 'only what came in after the read');
});

test("tickets wait's loop pauses while nothing is new and returns the news once some comes in; it ends with none when gone or following nothing", async (t) => {
  const b = await world(t);
  await b.poll();
  await subscribe('s-wait', { ticket: 'ENG-2' }, { linear: b.client });
  let paused = 0;
  let resume;
  const waiting = waitNews('s-wait', { gone: () => false, pause: () => { paused++; return new Promise((r) => { resume = r; }); } });
  await Promise.resolve();
  assert.equal(paused, 1, 'nothing new: it pauses');
  b.say('ENG-2', 'came in');
  await b.poll();
  resume();
  assert.deepEqual((await waiting).map((e) => e.text), ['came in']);
  assert.deepEqual(await waitNews('s-wait', { gone: () => true, pause: () => assert.fail('a gone session never pauses') }), []);
  assert.deepEqual(await waitNews('s-nobody', { gone: () => false, pause: () => assert.fail('following nothing never pauses') }), []);
});

test('the sweep forgets each subscribed session that no longer runs, record, feed and marks, and none while liveness is unknown', async (t) => {
  const b = await world(t);
  await b.poll();
  for (const session of ['s-live', 's-dead']) await subscribe(session, { ticket: 'ENG-2' }, { linear: b.client });
  b.say('ENG-2', 'news');
  await b.poll();
  signalNews('s-dead');
  readNews('s-dead');
  const files = (session) => ['.jsonl', '.read.json', '.shown.json'].map((ext) => feedFile(session).replace(/\.jsonl$/, ext)).filter((f) => fs.existsSync(f));
  assert.equal(files('s-dead').length, 3);
  assert.deepEqual(await forgetGoneSessions({ live: () => null }), [], 'unknown liveness forgets none');
  const gone = await forgetGoneSessions({ live: () => new Map([['s-live', {}]]) });
  assert.deepEqual([gone.includes('s-dead'), gone.includes('s-live')], [true, false]);
  assert.deepEqual([subscriptionsOf('s-dead'), files('s-dead')], [[], []]);
  assert.deepEqual(subscriptionsOf('s-live'), [{ ticket: 'ENG-2' }]);
  const before = b.linear.calls.length;
  await forgetGoneSessions({ live: () => new Map() });
  await b.poll();
  assert.equal(b.linear.calls.slice(before).filter((c) => c.query.includes('comments(first') && c.variables.filter.issue.or.some((m) => m.number)).length, 0, 'no Linear query for a forgotten session');
});

// docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md
test("a session comments only on what it follows, answers only a comment naming kickflip, and never hears its own comment back", async (t) => {
  const b = await world(t);
  await b.poll();
  await assert.rejects(commentAs('s-c', { ticket: 'ENG-2', text: 'hi' }, { linear: b.client }), /subscribe to the ticket or its project first/);
  await subscribe('s-c', { team: 'ENG', project: 'Web' }, { linear: b.client });
  await assert.rejects(commentAs('s-c', { ticket: 'ENG-1', text: 'hi' }, { linear: b.client }), /you don't follow ENG-1 or its project/);
  await assert.rejects(commentAs('s-c', { ticket: 'ENG-2', text: '  ' }, { linear: b.client }), /needs the words/);
  const plain = b.say('ENG-2', 'Seen it on Safari too.');
  const asked = b.say('ENG-3', '@kickflip why is it slow?');
  await b.poll();
  await assert.rejects(commentAs('s-c', { ticket: 'ENG-2', text: 'Thanks', answers: plain }, { linear: b.client }), /names no kickflip/);
  await assert.rejects(commentAs('s-c', { ticket: 'ENG-2', text: 'Thanks', answers: 'c404' }, { linear: b.client }), /no comment c404 on ENG-2/);
  assert.equal(b.w.issues['ENG-2'].comments, undefined, 'nothing posted while refused');
  await commentAs('s-c', { ticket: 'eng-3', text: 'The poll reads twice.', answers: asked }, { linear: b.client });
  await commentAs('s-c', { ticket: 'ENG-2', text: 'Status: looking into it.' }, { linear: b.client });
  assert.deepEqual([b.w.issues['ENG-3'].comments, b.w.issues['ENG-2'].comments], [[`The poll reads twice.\n${githubSignOffLine()}`], [`Status: looking into it.\n${githubSignOffLine()}`]]);
  readNews('s-c');
  for (const c of b.w.issueComments.slice(-2)) c.createdAt = new Date(Date.now() + 3_600_000).toISOString();
  await b.poll();
  assert.deepEqual(readNews('s-c'), [], 'its own comments are passed over');
  await unsubscribe('s-c', { team: 'ENG', project: 'web' });
  assert.equal(fs.existsSync(feedFile('s-c')), false, 'the feed goes with the last subscription');
});
