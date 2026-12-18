// [Any session subscribes to a Linear project or ticket](../docs/adr/2026-12-09-0130-any-session-subscribes-to-a-linear-project-or-ticket.md)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';
import { eventLog, fakeLinear, linearWorld } from '../shared/test-helpers.mjs';

const home = tempDir('subscriptions-');
process.env.HOME = home;
const { commentAs, feedFile, forgetGoneSessions, newsLine, NOT_THE_OWNER, readNews, showTicket, signalNews, subscribe, subscriptionsOf, unsubscribe, waitNews } = await import('./subscriptions.mjs');
const { pollLinearComments } = await import('./linear-comments.mjs');
const { NEWS_HISTORY, NEWS_ISSUES, savedClient } = await import('./linear.mjs');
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
    // A change to issue id as Linear's history records it, made by actor (null: an integration's). → its createdAt
    change: (id, entry, actor = { name: 'Ann' }) => {
      const at = later();
      (w.issues[id].history ||= []).push({ createdAt: at, actor, ...entry });
      return at;
    },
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
  assert.equal(b.linear.calls.slice(before).filter((c) => c.query.includes('history(first')).length, 1, 'one query for new tickets and changes');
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

test("a session hears a comment at its mark's millisecond, or one readable behind it, each once", async (t) => {
  const b = await world(t);
  await subscribe('s-late', { ticket: 'ENG-2' }, { linear: b.client });
  b.say('ENG-2', 'first');
  await b.poll();
  const { createdAt } = b.w.issueComments.at(-1);
  const readable = (id, offset) => b.w.issueComments.push({ id, issue: 'ENG-2', body: id, createdAt: new Date(Date.parse(createdAt) + offset).toISOString(), user: null });
  readable('same-ms', 0);
  await b.poll();
  readable('late', -5_000);
  await b.poll();
  await b.poll();
  assert.deepEqual(readNews('s-late').map((e) => e.text), ['first', 'same-ms', 'late']);
  await unsubscribe('s-late', { ticket: 'ENG-2' });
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
  assert.deepEqual([b.w.issues['ENG-3'].comments, b.w.issues['ENG-2'].comments], [[`The poll reads twice.\n\n${githubSignOffLine()}`], [`Status: looking into it.\n\n${githubSignOffLine()}`]]);
  readNews('s-c');
  for (const c of b.w.issueComments.slice(-2)) c.createdAt = new Date(Date.now() + 3_600_000).toISOString();
  await b.poll();
  assert.deepEqual(readNews('s-c'), [], 'its own comments are passed over');
  await unsubscribe('s-c', { team: 'ENG', project: 'web' });
  assert.equal(fs.existsSync(feedFile('s-c')), false, 'the feed goes with the last subscription');
});

// [One hub-wide record of our own posts](../docs/adr/2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md)
test("a session's comment on a board task's issue is heard by no listener, the board and other sessions included; the owner's own still is", async (t) => {
  const b = await world(t);
  await b.poll();
  await subscribe('s-writer', { ticket: 'ENG-1' }, { linear: b.client });
  await subscribe('s-reader', { team: 'ENG', project: 'Backend Audit' }, { linear: b.client });
  await commentAs('s-writer', { ticket: 'ENG-1', text: 'Status: looking into it.' }, { linear: b.client });
  b.say('ENG-1', 'kickflip, any news?', b.w.viewer);
  for (const c of b.w.issueComments) c.createdAt = new Date(Date.now() + 3_600_000).toISOString();
  b.w.issueComments.at(-1).createdAt = new Date(Date.now() + 3_660_000).toISOString();
  const before = b.woken().length;
  assert.deepEqual(await b.poll(), []);
  assert.deepEqual(b.woken().slice(before), ['kickflip, any news?'], "the board hears the owner's comment, not the session's");
  assert.deepEqual(readNews('s-reader').map((e) => e.text), ['kickflip, any news?']);
  assert.deepEqual(readNews('s-writer').map((e) => e.text), ['kickflip, any news?']);
  await unsubscribe('s-writer', { ticket: 'ENG-1' });
  await unsubscribe('s-reader', { team: 'ENG', project: 'Backend Audit' });
});

test("a ticket kickflip made and an edit it made reach a session's feed marked as ours; the owner's own edit and ticket reach it as theirs", async (t) => {
  const b = await world(t);
  await b.poll();
  await subscribe('s-ours', { team: 'ENG', project: 'Web' }, { linear: b.client });
  const made = (await b.client.createIssue(/** @type {any} */ ({ team: 'ENG', project: 'Web', title: 'Split the poll' }))).identifier;
  Object.assign(b.w.issues[made], { project: WEB, title: 'Split the poll', creator: 'Love', createdAt: new Date(Date.now() + 1_000).toISOString() });
  Object.assign(b.w, { now: new Date(Date.now() + 2_000).toISOString() });
  await b.client.moveIssue(await b.client.issue('ENG-2'), 'started');
  b.change('ENG-2', { id: 'history-owner', fromState: { id: 's-prog', name: 'In Progress' }, toState: { id: 's-done', name: 'Done' } }, b.w.viewer);
  b.w.issues['ENG-60'] = { team: 'ENG', project: WEB, state: 's-todo', assignee: null, title: 'By hand', creator: 'Love', createdAt: new Date(Date.now() + 3_600_000).toISOString() };
  assert.deepEqual(await b.poll(), []);
  const heard = readNews('s-ours');
  assert.deepEqual(heard.map((e) => Boolean(e.ours)), [true, true, false, false]);
  assert.deepEqual(heard.map((e) => newsLine(e)), [
    `new ticket ${made} by kickflip: Split the poll https://linear.app/acme/issue/${made}`,
    'state of ENG-2 by kickflip: Todo → In Progress',
    'state of ENG-2 by Love: In Progress → Done',
    'new ticket ENG-60 by Love: By hand https://linear.app/acme/issue/ENG-60',
  ]);
  await unsubscribe('s-ours', { team: 'ENG', project: 'Web' });
});

test("one query hears each session's tickets' and projects' state, assignee and title changes beside its new tickets, each by who made it", async (t) => {
  const b = await world(t);
  await b.poll();
  await subscribe('s-moves', { ticket: 'ENG-2' }, { linear: b.client });
  await subscribe('s-audit', { team: 'ENG', project: 'Backend Audit' }, { linear: b.client });
  b.change('ENG-2', { fromState: { name: 'Todo' }, toState: { name: 'In Progress' }, fromAssignee: null, toAssignee: { name: 'Ann' } });
  const renamed = b.change('ENG-2', { fromTitle: 'Slow poll', toTitle: 'The poll reads twice' }, null);
  b.change('ENG-3', { fromState: { name: 'Todo' }, toState: { name: 'Done' } });
  b.change('ENG-4', { fromAssignee: { name: 'Ann' }, toAssignee: null }, { name: 'Bo' });
  const onOne = b.say('ENG-1', 'A comment changes nothing.');
  b.file('ENG-5', AUDIT, 'A new audit issue');
  b.change('ENG-5', { fromState: null, toState: { name: 'Todo' } });
  const before = b.linear.calls.length;
  assert.deepEqual(await b.poll(), []);
  assert.equal(b.linear.calls.slice(before).filter((c) => c.query.includes('history(first')).length, 1, 'one query for new tickets and changes');
  const moves = readNews('s-moves');
  assert.deepEqual(moves.map((e) => newsLine(e)), [
    'state of ENG-2 by Ann: Todo → In Progress',
    'assignee of ENG-2 by Ann: none → Ann',
    'title of ENG-2: Slow poll → The poll reads twice',
  ]);
  assert.deepEqual(moves[2], { kind: 'change', ticket: 'ENG-2', field: 'title', from: 'Slow poll', to: 'The poll reads twice', at: renamed, url: 'https://linear.app/acme/issue/ENG-2' }, "an integration's change has no by");
  assert.deepEqual(readNews('s-audit').map((e) => newsLine(e)), [
    `comment ${onOne} on ENG-1 by Ann`,
    'assignee of ENG-4 by Bo: Ann → none',
    'new ticket ENG-5 by Bo: A new audit issue https://linear.app/acme/issue/ENG-5',
  ], "a project's changes, never a new ticket's first state");
  await b.poll();
  assert.deepEqual([readNews('s-moves'), readNews('s-audit')], [[], []], 'heard once');
});

test("tickets show prints a ticket as Linear has it now and the session's feed on it, oldest first, reading nothing", async (t) => {
  const b = await world(t);
  await b.poll();
  await subscribe('s-show', { ticket: 'ENG-2' }, { linear: b.client });
  Object.assign(b.w.issues['ENG-2'], { title: 'The poll reads twice', state: 's-prog', assignee: 'user-ann', assigneeName: 'Ann' });
  b.change('ENG-2', { fromState: { name: 'Todo' }, toState: { name: 'In Progress' } });
  const asked = b.say('ENG-2', 'kickflip, on it?');
  b.say('ENG-3', 'Not on two.');
  await b.poll();
  assert.equal(await showTicket('s-show', 'eng-2', { linear: b.client }), [
    'ENG-2: The poll reads twice',
    'In Progress · assigned to Ann · https://linear.app/acme/issue/ENG-2',
    NOT_THE_OWNER,
    'state of ENG-2 by Ann: Todo → In Progress https://linear.app/acme/issue/ENG-2',
    `comment ${asked} on ENG-2 by Ann https://linear.app/acme/issue/ENG-2#comment-${asked}\n  kickflip, on it?`,
  ].join('\n'), 'the change came before the comment, though the poll appended the comment first');
  assert.equal(readNews('s-show').length, 2, 'show marks nothing read');
  assert.equal(await showTicket('s-show', 'ENG-3', { linear: b.client }), 'ENG-3: ENG-3\nTodo · unassigned · https://linear.app/acme/issue/ENG-3\nnothing in your feed on it');
  await assert.rejects(showTicket('s-show', 'ENG-404', { linear: b.client }), /Linear has no ticket ENG-404/);
  await assert.rejects(showTicket('s-show', 'nope', { linear: b.client }), /a Linear ticket such as ENG-12, or a GitHub issue such as owner\/repo#12/);
});

test('more updated Linear issues than a page are read page by page, and a later page Linear fails holds the mark until every page reads', async (t) => {
  const b = await world(t);
  await b.poll();
  await subscribe('s-many', { team: 'ENG', project: 'Web' }, { linear: b.client });
  const ids = Array.from({ length: NEWS_ISSUES + 10 }, (_, k) => `ENG-${100 + k}`);
  for (const id of ids) {
    b.w.issues[id] = { team: 'ENG', project: WEB, state: 's-todo', assignee: null, createdAt: '2026-11-01T00:00:00Z' };
    b.change(id, { fromState: { name: 'Todo' }, toState: { name: 'In Progress' } });
  }
  b.w.failLaterPages = true;
  assert.match((await b.poll()).join('\n'), /could not read the new tickets and changes of the subscribed Linear tickets and projects \(Linear: Linear could not answer the page\)/);
  assert.deepEqual(readNews('s-many'), [], 'nothing heard while a page is unread');
  b.w.failLaterPages = false;
  const before = b.linear.calls.length;
  assert.deepEqual(await b.poll(), []);
  assert.equal(b.linear.calls.slice(before).filter((c) => c.query.includes('issues(first') && c.query.includes('history(first')).length, 2, 'a page of updated issues and the one after it');
  const heard = readNews('s-many');
  assert.deepEqual([heard.length, new Set(heard.map((e) => e.ticket)).size, heard.every((e) => e.kind === 'change')], [ids.length, ids.length, true], 'every issue on every page, once, from the held mark');
  await b.poll();
  assert.deepEqual(readNews('s-many'), [], 'heard once');
});

test("an issue's history past a page is read on until every change since the mark is in, whichever way Linear lists it", async (t) => {
  const b = await world(t);
  b.w.historyOrder = 'oldest';
  await b.poll();
  await subscribe('s-long', { ticket: 'ENG-2' }, { linear: b.client });
  b.w.issues['ENG-2'].history = Array.from({ length: NEWS_HISTORY * 2 + 5 }, (_, k) => ({ createdAt: `2026-11-${String(k + 1).padStart(2, '0')}T00:00:00Z`, actor: { name: 'Old' }, fromTitle: `t${k}`, toTitle: `t${k + 1}` }));
  b.change('ENG-2', { fromState: { name: 'Todo' }, toState: { name: 'In Progress' } });
  b.change('ENG-2', { fromTitle: 't25', toTitle: 'The poll reads twice' });
  b.change('ENG-2', { fromAssignee: null, toAssignee: { name: 'Ann' } }, { name: 'Bo' });
  const historyReads = (from) => b.linear.calls.slice(from).filter((c) => /h\d+: issue\(id: /.test(c.query)).length;
  let before = b.linear.calls.length;
  assert.deepEqual(await b.poll(), []);
  assert.equal(historyReads(before), 2, 'oldest first: the pages after the first, to the end');
  assert.deepEqual(readNews('s-long').map((e) => newsLine(e)), [
    'state of ENG-2 by Ann: Todo → In Progress',
    'title of ENG-2 by Ann: t25 → The poll reads twice',
    'assignee of ENG-2 by Bo: none → Ann',
  ], 'only the changes since the mark, oldest first');
  b.w.historyOrder = 'newest';
  b.change('ENG-2', { fromState: { name: 'In Progress' }, toState: { name: 'In Review' } });
  before = b.linear.calls.length;
  assert.deepEqual(await b.poll(), []);
  assert.equal(historyReads(before), 0, 'newest first: the first page already reaches the mark');
  assert.deepEqual(readNews('s-long').map((e) => newsLine(e)), ['state of ENG-2 by Ann: In Progress → In Review']);
});
