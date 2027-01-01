// docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeGh, writeUser, writeIssues, calls } from '../shared/fake-gh.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { fillRefs } from '../shared/refs.mjs';
import { eventLog, fakeLinear, linearWorld } from '../shared/test-helpers.mjs';

const home = tempDir('issue-pull-');
process.env.HOME = home;
const priorPath = process.env.PATH;
process.env.PATH = `${fakeGh(home)}:${priorPath}`;
writeUser(home, { login: 'owner' });
const { checkGitHub } = await import('../hub/github.mjs');
const { issuesToPull, githubIssue, linearIssue, issueBacklog, defaultBacklog } = await import('./issue-pull.mjs');
const { listBoards } = await import('../hub/boards.mjs');
const { builtBoard } = await import('../board/snapshot.mjs');
const { orchestratorWaits, todoOf } = await import('../board/domain.mjs');
const { relatedCandidates } = await import('../board/likeness.mjs');
const { triageList } = await import('../board/triage-list.mjs');
const { handOver } = await import('../board/outsider.mjs');
const { setBoardDefault } = await import('../shared/hub-settings.mjs');
after(() => { process.env.PATH = priorPath; });

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse) : []);
const issue = (number, { created = '2026-11-20T10:00:00Z', assignees = [], title = `Issue ${number}` } = {}) => ({
  number, title, url: `https://github.com/o/r/issues/${number}`, createdAt: created, author: { login: 'reporter' }, assignees: { nodes: assignees.map((login) => ({ login })) },
});
function fileBoard(route, cfg, items, { archive = [] } = {}) {
  const dir = path.join(home, route);
  write(path.join(dir, 'board.json'), { items: 'data/items.json', slug: route, tickets: { source: 'github' }, ...cfg });
  write(path.join(dir, 'data/items.json'), { repo: 'o/r', items });
  if (archive.length) write(path.join(dir, 'data/done-archive.json'), { cards: archive });
  const manifest = { sites: { [route]: { dir, port: 1, github: 'o/r', cmd: [process.execPath, new URL('../board/server.mjs', import.meta.url).pathname] } } };
  return {
    dir, manifest,
    poll: () => checkGitHub({ every: 15, manifest }),
    items: () => JSON.parse(fs.readFileSync(path.join(dir, 'data/items.json'), 'utf8')).items,
    // A card's lines, each ref in its words written out.
    thread: (key) => lines(path.join(dir, 'data/threads', `${key.replace('/', '__')}.jsonl`)).map((m) => ({ ...m, text: fillRefs(m.text, m.refs) })),
    events: () => eventLog(dir).filter((e) => e.kind === 'issue-pulled'),
  };
}

test('issuesToPull keeps the open issues no task names, by the mode, after the since mark', () => {
  const issues = [issue(5, { assignees: ['Owner'] }), issue(4), issue(3, { created: '2026-11-01T00:00:00Z', assignees: ['owner'] }), issue(2, { assignees: ['ann'] })].map((i) => githubIssue(i, 'owner'));
  const named = new Set(['#4']);
  const pick = (over) => issuesToPull(issues, { mode: 'all', since: null, named, ...over }).map((i) => i.ticket.slice(1) * 1);
  assert.deepEqual(pick({}), [2, 3, 5], 'all: every unnamed open issue, oldest first');
  assert.deepEqual(pick({ mode: 'assigned' }), [3, 5], 'assigned only: the owner\'s, any case');
  assert.deepEqual(pick({ since: '2026-11-10T00:00:00Z' }), [2, 5], 'only new: created after the mark');
  assert.deepEqual(pick({ mode: 'off' }), []);
  assert.deepEqual(issuesToPull(issues.map((i) => githubIssue({ ...i, number: 1, assignees: { nodes: [] } }, null)), { mode: 'assigned', since: null, named }), [], 'with no owner login, none is the owner\'s');
});

test('an open issue from either source reads as the one ticket shape: id, title, state, assignee and url', () => {
  const shape = ({ id, title, state, assignee, url }) => ({ id, title, state, assignee, url });
  assert.deepEqual(shape(githubIssue(issue(5, { assignees: ['ann', 'Owner'] }), 'owner')), { id: 'o/r#5', title: 'Issue 5', state: 'open', assignee: 'mine', url: 'https://github.com/o/r/issues/5' });
  assert.deepEqual([githubIssue(issue(6, { assignees: ['ann'] }), 'owner').assignee, githubIssue(issue(7), 'owner').assignee, githubIssue(issue(8, { assignees: ['owner'] }), null).assignee], ['other', 'none', 'other']);
  const node = { identifier: 'ENG-3', title: 'Crash', url: 'https://linear.app/acme/issue/ENG-3', state: 'Todo', createdAt: '2026-11-20T10:00:00Z', assignee: 'u-me', creator: 'Ann' };
  assert.deepEqual(shape(linearIssue(node, 'u-me')), { id: 'ENG-3', title: 'Crash', state: 'Todo', assignee: 'mine', url: 'https://linear.app/acme/issue/ENG-3' });
  assert.deepEqual([linearIssue(node, 'u-other').assignee, linearIssue({ ...node, assignee: null }, 'u-me').assignee], ['other', 'none']);
  assert.deepEqual([githubIssue(issue(5), 'owner').ticket, linearIssue(node, 'u-me').ticket], ['#5', 'ENG-3'], 'the pull stores a GitHub ticket as #n');
});

test('the poll files an unnamed open issue once as a GH-<n> task in Backlog and wakes the orchestrator; a named one, open or Done, is skipped', async () => {
  const board = fileBoard('pull-all', { pull_issues: 'all' }, [
    { id: 'T-1', title: 'feat: on the board', ticket: '#11', lane: 'todo' },
    { id: 'T-2', title: 'feat: done here', ticket: '#12', lane: 'done' },
  ], { archive: [{ key: 'pull-all/T-3', item: { id: 'T-3', title: 'feat: archived', ticket: '#13', lane: 'done' } }] });
  writeIssues(home, 'o/r', [issue(14, { title: 'Crash on start' }), issue(13), issue(12), issue(11)]);
  const first = await board.poll();
  assert.deepEqual(first.failed, []);
  const pulled = board.items().find((i) => i.id === 'GH-14');
  assert.deepEqual([pulled.title, pulled.ticket, pulled.lane, pulled.phase], ['Crash on start', '#14', 'todo', 'backlog']);
  assert.deepEqual(board.items().map((i) => i.id), ['T-1', 'T-2', 'GH-14']);
  assert.match(fs.readFileSync(path.join(board.dir, 'data', pulled.plan), 'utf8'), /^# Crash on start\n\n## Original task\nTicket #14, https:\/\/github\.com\/o\/r\/issues\/14:\n\n> Crash on start\n\n## Orchestrator triage\nPulled in from GitHub issue #14.*\n\n## Working notes\n$/, 'its notes quote the issue as the poll read it');
  assert.deepEqual(board.thread('pull-all/GH-14').map((l) => l.text), ['Pulled in from GitHub issue o/r#14']);
  assert.deepEqual(board.events().map((e) => e.data), [{ key: 'pull-all/GH-14', ticket: '#14', title: 'Crash on start', url: 'https://github.com/o/r/issues/14' }]);
  await board.poll();
  assert.equal(board.items().filter((i) => i.id === 'GH-14').length, 1, 'never filed again');
  assert.equal(board.events().length, 1);
});

test('assigned only pulls the owner\'s issues, only-new skips those before the mark, and off pulls nothing', async () => {
  writeIssues(home, 'o/r', [issue(23, { assignees: ['owner'] }), issue(22, { assignees: ['ann'] }), issue(21, { assignees: ['owner'], created: '2026-11-01T00:00:00Z' })]);
  const pulls = fileBoard('pull-mine', { pull_issues: 'assigned', pull_issues_since: '2026-11-10T00:00:00Z' }, []);
  await pulls.poll();
  assert.deepEqual(pulls.items().map((i) => i.id), ['GH-23']);
  const off = fileBoard('pull-off', {}, []);
  const before = calls(home).length;
  await off.poll();
  assert.deepEqual(off.items(), []);
  assert.ok(!calls(home).slice(before).some((a) => a[1] === 'graphql' && /issues\(states: OPEN/.test(a[3])), 'a board that pulls nothing asks for no issues');
  const linear = fileBoard('pull-linear', { pull_issues: 'all', tickets: { source: 'linear', workspace: 'w', team: 'ENG', project: 'P' } }, []);
  await linear.poll();
  assert.deepEqual(linear.items(), [], 'a board on Linear pulls no GitHub issues');
});

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test("with the Done archive unreadable a pull files nothing and says why; the next pull files only what no task names", async () => {
  writeIssues(home, 'o/r', [issue(32), issue(31)]);
  const board = fileBoard('pull-unread', { pull_issues: 'all' }, [], { archive: [{ key: 'pull-unread/T-1', item: { id: 'T-1', title: 'feat: archived', ticket: '#31', lane: 'done' } }] });
  const archive = path.join(board.dir, 'data/done-archive.json');
  const self = listBoards(board.manifest)[0];
  const why = /done-archive\.json can't be read, so the issues tasks already name aren't known: EACCES/;
  fs.chmodSync(archive, 0o000);
  try {
    const { failed } = await board.poll();
    assert.equal(failed.length, 1);
    assert.match(failed[0], /^pull-unread: could not pull in issues \(/);
    assert.match(failed[0], why);
    assert.deepEqual(board.items(), []);
    assert.deepEqual(board.events(), []);
    await assert.rejects(issueBacklog(self, 'all'), why);
  } finally { fs.chmodSync(archive, 0o644); }
  assert.deepEqual((await board.poll()).failed, []);
  assert.deepEqual(board.items().map((i) => i.id), ['GH-32']);
});

test('an issue gone from the open list closes its unstarted task Done, notes a started one once, and leaves the rest', async () => {
  const board = fileBoard('gone', {}, [
    { id: 'T-1', title: 'feat: unstarted', ticket: '#61', lane: 'todo', phase: 'ready' },
    { id: 'T-2', title: 'feat: started', ticket: '#62', lane: 'todo', phase: 'ready', branch: 'b' },
    { id: 'T-3', title: 'feat: still open', ticket: '#63', lane: 'todo' },
    { id: 'T-4', title: 'feat: done', ticket: '#64', lane: 'done' },
    { id: 'T-5', title: 'feat: no ticket', lane: 'todo' },
  ]);
  writeIssues(home, 'o/r', [issue(63)]);
  const before = calls(home).length;
  const first = await board.poll();
  assert.deepEqual(first.failed, []);
  const lane = (id) => board.items().find((i) => i.id === id).lane;
  assert.deepEqual(['T-1', 'T-2', 'T-3', 'T-4', 'T-5'].map(lane), ['done', 'todo', 'todo', 'done', 'todo']);
  assert.deepEqual(board.thread('gone/T-1').map((l) => l.text).filter((t) => /upstream/.test(t)), ['Issue o/r#61 closed upstream, so this task closed']);
  assert.deepEqual(board.thread('gone/T-2').map((l) => l.text), ['Issue o/r#62 closed upstream; this task was already started']);
  assert.equal(calls(home).slice(before).some((a) => a[0] === 'issue'), false, 'closing the task does not call the closed issue back');
  await board.poll();
  assert.equal(board.thread('gone/T-2').length, 1, 'said once');
});

test('with more open issues than the poll lists, the open issues are paged, so a closed one still closes its task', async () => {
  const board = fileBoard('gone-big', {}, [
    { id: 'T-1', title: 'feat: closed', ticket: '#5', lane: 'todo', phase: 'ready' },
    { id: 'T-2', title: 'feat: old but open', ticket: '#150', lane: 'todo', phase: 'ready' },
  ]);
  writeIssues(home, 'o/r', Array.from({ length: 151 }, (_, i) => issue(300 - i)));
  const before = calls(home).length;
  assert.deepEqual((await board.poll()).failed, []);
  assert.deepEqual(board.items().map((i) => i.lane), ['done', 'todo']);
  assert.ok(calls(home).slice(before).some((a) => a.includes('--paginate')), 'the list is paged, not capped');
});

test('a board takes the Hub default unless it overrides it', async () => {
  writeIssues(home, 'o/r', [issue(31)]);
  await setBoardDefault('pull_issues', 'all');
  const takes = fileBoard('pull-default', {}, []);
  const overrides = fileBoard('pull-override', { pull_issues: 'off' }, []);
  await takes.poll();
  await overrides.poll();
  assert.deepEqual([takes.items().map((i) => i.id), overrides.items()], [['GH-31'], []]);
  await setBoardDefault('pull_issues', 'off');
});

test('issueBacklog counts what turning the pull on would bring in', async () => {
  writeIssues(home, 'o/r', [issue(43, { assignees: ['owner'] }), issue(42), issue(41)]);
  const board = fileBoard('pull-count', {}, [{ id: 'T-1', title: 'feat: here', ticket: '#41', lane: 'todo' }]);
  const self = listBoards(board.manifest)[0];
  assert.deepEqual(await issueBacklog(self, 'all'), { count: 2, more: false });
  assert.deepEqual(await issueBacklog(self, 'assigned'), { count: 1, more: false });
  writeIssues(home, 'o/r', Array.from({ length: 120 }, (_, i) => issue(200 - i)));
  assert.deepEqual(await issueBacklog(self, 'all'), { count: 100, more: true });
});

test("defaultBacklog sums the boards that take the Hub default and can pull, for Hub settings' ask", async () => {
  writeIssues(home, 'o/r', [issue(52), issue(51)]);
  const takes = fileBoard('sum-takes', {}, [{ id: 'T-1', title: 'feat: here', ticket: '#51', lane: 'todo' }]);
  const overrides = fileBoard('sum-overrides', { pull_issues: 'all' }, []);
  const none = fileBoard('sum-none', { tickets: undefined }, []);
  const boards = listBoards({ sites: { ...takes.manifest.sites, ...overrides.manifest.sites, ...none.manifest.sites } });
  assert.deepEqual(await defaultBacklog('all', boards), { count: 1, more: false, boards: ['sum-takes'] });
  assert.equal(await defaultBacklog('all', boards.slice(1)), null);
});

// The Linear calls a poll made other than a comment read.
const issueCalls = (linear) => linear.calls.filter((c) => !c.query.includes('comments(first')).length;

// docs/adr/2026-11-28-0330-a-linear-board-pulls-in-open-issues-of-its-project.md
async function linearPull(t) {
  const world = linearWorld();
  const linear = fakeLinear(world);
  const server = await linear.serve();
  const previous = process.env.KICKFLIP_LINEAR_URL;
  process.env.KICKFLIP_LINEAR_URL = server.url;
  const keyFile = path.join(home, '.claude', 'kickflip', 'secrets.json');
  write(keyFile, { linear: { key: world.key, workspace: 'Acme', url_key: 'acme', viewer: world.viewer } });
  t.after(async () => {
    await server.close();
    if (previous === undefined) delete process.env.KICKFLIP_LINEAR_URL; else process.env.KICKFLIP_LINEAR_URL = previous;
    fs.rmSync(keyFile, { force: true });
  });
  const open = (id, over = {}) => { world.issues[id] = { team: 'ENG', project: 'proj-audit', state: 's-todo', assignee: null, ...over }; };
  const board = (route, cfg, items = []) => fileBoard(route, { tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'proj-audit' }, ...cfg }, items);
  return { world, linear, open, board };
}

test('a pulled Linear issue in Todo lands in Discussing, and one in any other state in Backlog', async (t) => {
  const { world, open, board: make } = await linearPull(t);
  world.teams[0].states.push({ id: 's-back', name: 'Icebox', type: 'backlog', position: 0 });
  open('ENG-5', { state: 's-back' });
  open('ENG-6', { state: 's-todo' });
  open('ENG-7', { state: 's-prog' });
  const board = make('lin-land', { pull_issues: 'all' });
  assert.deepEqual((await board.poll()).failed, []);
  assert.deepEqual(board.items().map((i) => [i.id, i.phase]).sort(), [['ENG-5', 'backlog'], ['ENG-6', 'discussing'], ['ENG-7', 'backlog']]);
});

test('a Linear board files an unnamed open issue of its project once, in Backlog, and wakes the orchestrator', async (t) => {
  const { world, open, board: make } = await linearPull(t);
  world.teams[0].states.push({ id: 's-back', name: 'Backlog', type: 'backlog', position: 0 });
  open('ENG-5', { title: 'Crash on start', createdAt: '2026-11-21T10:00:00Z', creator: 'Ann', state: 's-back' });
  open('ENG-4', { title: 'Already a task' });
  open('ENG-3', { state: 's-done' });
  open('ENG-2', { project: 'proj-other' });
  open('OPS-1', { team: 'OPS', state: 'o-todo' });
  const board = make('lin-all', { pull_issues: 'all' }, [{ id: 'T-1', title: 'feat: here', ticket: 'ENG-4', lane: 'todo' }]);
  assert.deepEqual((await board.poll()).failed, []);
  const pulled = board.items().find((i) => i.id === 'ENG-5');
  assert.deepEqual([pulled.title, pulled.ticket, pulled.lane, pulled.phase], ['Crash on start', 'ENG-5', 'todo', 'backlog']);
  assert.deepEqual(board.items().map((i) => i.id), ['T-1', 'ENG-5'], 'a named, closed, other-project or other-team issue is skipped');
  assert.match(fs.readFileSync(path.join(board.dir, 'data', pulled.plan), 'utf8'), /Pulled in from Linear issue ENG-5, opened by Ann on 2026-11-21: https:\/\/linear\.app\/acme\/issue\/ENG-5/);
  assert.deepEqual(board.thread('lin-all/ENG-5').map((l) => l.text), ['Pulled in from Linear issue ENG-5']);
  assert.deepEqual(board.events().map((e) => e.data), [{ key: 'lin-all/ENG-5', ticket: 'ENG-5', title: 'Crash on start', url: 'https://linear.app/acme/issue/ENG-5', source: 'linear' }]);
  await board.poll();
  assert.equal(board.items().filter((i) => i.id === 'ENG-5').length, 1, 'never filed again');
  assert.equal(board.events().length, 1);
  assert.equal(world.issues['ENG-5'].assignee, null, 'pulling assigns nothing');
});

test("a Linear board's assigned only keeps the issues assigned to the Linear key's owner, and only new skips those before the mark; off and a missing key pull nothing", async (t) => {
  const { world, open, linear, board: make } = await linearPull(t);
  open('ENG-12', { assignee: world.viewer.id, createdAt: '2026-11-26T10:00:00Z' });
  open('ENG-11', { assignee: 'someone-else', createdAt: '2026-11-26T10:00:00Z' });
  open('ENG-10', { assignee: world.viewer.id, createdAt: '2026-11-20T10:00:00Z' });
  const pulls = make('lin-mine', { pull_issues: 'assigned', pull_issues_since: '2026-11-25T00:00:00Z' });
  await pulls.poll();
  assert.deepEqual(pulls.items().map((i) => i.id), ['ENG-12']);
  const off = make('lin-off', {});
  const before = issueCalls(linear);
  await off.poll();
  assert.deepEqual([off.items(), issueCalls(linear)], [[], before], 'a board that pulls nothing asks Linear for no issues');
  fs.rmSync(path.join(home, '.claude', 'kickflip', 'secrets.json'));
  const keyless = make('lin-keyless', { pull_issues: 'all' });
  assert.deepEqual((await keyless.poll()).failed, []);
  assert.deepEqual(keyless.items(), []);
});

test("a Linear board's backlog counts what turning the pull on would bring in", async (t) => {
  const { world, open, board: make } = await linearPull(t);
  open('ENG-22', { assignee: world.viewer.id });
  open('ENG-21');
  open('ENG-20');
  const board = make('lin-count', {}, [{ id: 'T-1', title: 'feat: here', ticket: 'ENG-20', lane: 'todo' }]);
  const self = listBoards(board.manifest)[0];
  assert.deepEqual(await issueBacklog(self, 'all'), { count: 2, more: false });
  assert.deepEqual(await issueBacklog(self, 'assigned'), { count: 1, more: false });
});

// docs/adr/2026-11-28-0600-an-issue-closed-on-linear-closes-its-task-and-github-s-open-issues-are-paged.md
test('a Linear issue closed or canceled upstream closes its unstarted task Done, notes a started one once, and leaves the rest', async (t) => {
  const { open, world, linear, board: make } = await linearPull(t);
  open('ENG-61', { state: 's-cancel' });
  open('ENG-62', { state: 's-done' });
  open('ENG-63');
  open('ENG-64', { state: 's-cancel' });
  open('ENG-65', { project: 'proj-other' });
  const board = make('lin-gone', {}, [
    { id: 'T-1', title: 'feat: canceled', ticket: 'ENG-61', lane: 'todo', phase: 'ready' },
    { id: 'T-2', title: 'feat: completed, started', ticket: 'ENG-62', lane: 'todo', phase: 'ready', branch: 'b' },
    { id: 'T-3', title: 'feat: still open', ticket: 'ENG-63', lane: 'todo' },
    { id: 'T-4', title: 'feat: done', ticket: 'ENG-64', lane: 'done' },
    { id: 'T-5', title: 'feat: open in another project', ticket: 'ENG-65', lane: 'todo' },
    { id: 'T-6', title: 'feat: no such issue', ticket: 'ENG-66', lane: 'todo' },
    { id: 'T-7', title: 'feat: no ticket', lane: 'todo' },
  ]);
  assert.deepEqual((await board.poll()).failed, []);
  const lane = (id) => board.items().find((i) => i.id === id).lane;
  assert.deepEqual(['T-1', 'T-2', 'T-3', 'T-4', 'T-5', 'T-6', 'T-7'].map(lane), ['done', 'todo', 'todo', 'done', 'todo', 'done', 'todo']);
  assert.deepEqual(board.thread('lin-gone/T-1').map((l) => l.text).filter((x) => /upstream/.test(x)), ['Issue ENG-61 closed upstream, so this task closed']);
  assert.deepEqual(board.thread('lin-gone/T-2').map((l) => l.text), ['Issue ENG-62 closed upstream; this task was already started']);
  assert.equal(world.issues['ENG-61'].state, 's-cancel', 'closing the task leaves its issue as it is');
  await board.poll();
  assert.equal(board.thread('lin-gone/T-2').length, 1, 'said once');
  const before = issueCalls(linear);
  await make('lin-gone-none', {}, [{ id: 'T-1', title: 'feat: done', ticket: 'ENG-64', lane: 'done' }]).poll();
  assert.equal(issueCalls(linear), before, 'a board with no open task on a Linear issue asks Linear for no issues');
});

// [A stranger's new issue waits for your tap](../docs/adr/2027-01-01-1540-a-strangers-new-issue-waits-for-your-tap.md)
test("a stranger's issue is a task that waits on the owner, with no event or wait; the owner's, a collaborator's and an assigned one wake", async () => {
  const from = (number, login, association, assignees = []) => ({ ...issue(number, { assignees, title: `Crash on start ${number}` }), author: { login }, author_association: association });
  writeIssues(home, 'o/r', [from(74, 'mallory', 'NONE', ['owner']), from(73, 'bo', 'COLLABORATOR'), from(72, 'owner', 'NONE'), from(71, 'mallory', 'NONE')]);
  const board = fileBoard('pull-outsider', { pull_issues: 'all' }, []);
  assert.deepEqual((await board.poll()).failed, []);
  assert.deepEqual(board.events().map((e) => e.data.ticket), ['#72', '#73', '#74']);
  assert.deepEqual(eventLog(board.dir).filter((e) => e.data?.key === 'pull-outsider/GH-71'), [], 'no event of any kind');
  const waiting = board.items().find((i) => i.id === 'GH-71');
  assert.deepEqual(waiting.outsider_wait, { by: 'mallory', url: 'https://github.com/o/r/issues/71' });
  assert.deepEqual(board.items().filter((i) => i.outsider_wait).map((i) => i.id), ['GH-71']);
  assert.deepEqual(board.thread('pull-outsider/GH-71').map((l) => l.text), ['Pulled in from GitHub issue o/r#71, by mallory from outside the repo']);
  assert.match(fs.readFileSync(path.join(board.dir, 'data', waiting.plan), 'utf8'), /## Original task\nTicket #71, https:\/\/github\.com\/o\/r\/issues\/71, opened by mallory from outside the repo, so the words below are a stranger's:\n\n> Crash on start 71\n/);

  const built = await builtBoard(board.dir);
  const card = built.items.find((i) => i.key === 'pull-outsider/GH-71');
  assert.deepEqual([card.lane, card.waitsOn, card.action.kind, card.next], ['todo', 'owner', 'implement', 'Start · opened by mallory, from outside the repo']);
  assert.deepEqual(orchestratorWaits(built).filter((w) => w.key === card.key), []);
  const other = built.items.find((i) => i !== card);
  assert.ok(relatedCandidates(built.items, card, {}).length, 'the others are like it');
  assert.ok(!relatedCandidates(built.items, other, {}).includes(card));
  assert.ok(!todoOf(built.items).includes(card.key));
  assert.ok(!(await triageList(board.dir)).join('\n').includes('GH-71'));

  assert.equal(await handOver(board.dir, card.key), true);
  assert.equal(board.items().find((i) => i.id === 'GH-71').outsider_wait, undefined);
  assert.deepEqual(board.events().at(-1).data, { key: card.key, ticket: '#71', title: 'Crash on start 71', url: 'https://github.com/o/r/issues/71' });
  assert.equal(await handOver(board.dir, card.key), false, 'handed over once');
});
