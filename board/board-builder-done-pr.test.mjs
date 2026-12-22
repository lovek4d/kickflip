import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { fakeLinear, linearWorld, until } from '../shared/test-helpers.mjs';
import { opensPRs, settingsOf, shownCard } from './store.mjs';
import { buildBoard } from './domain.mjs';
import { launchLanders } from './land-pass.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';
import { fakeGh, writeLimit, writeOpen, writeOpenedMeanwhile, calls } from '../shared/fake-gh.mjs';
import { clock } from '../hub/schedule.mjs';
import { boardWith, home, at, site, write, read, run, board, wave, git, commit, scratchRepo, boardWorktree as worktree, land, branches, onOrch, launched, record, itemOf, threadOf, remoteBoard, onHome } from './board-fixture.mjs';

// builder done on a board whose cards open PRs or push to a remote: GitHub boards, a task's own PR base, PR bodies,
// rebased PRs, and the hub board's Merge and PR modes. board-builder-done.test.mjs keeps the finish, verify and Merge tap.

test('on a GitHub board, builder done sends the build for review: it pushes the branch, opens a draft PR, and the card moves to it with its record closed', async () => {
  const ghDir = path.join(home, 'gh');
  const origin = remoteBoard(() => ({ github: 'owner/project' }));
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  for (const id of ['A1', 'A2']) launched('orch', `w/${id}`);
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  const main = git(origin, 'rev-parse', 'main');
  // docs/adr/2026-11-11-1700-commits-are-conventional-and-name-their-card-in-a-refs-trailer.md: the builder titles the
  // PR with a Conventional subject, checked before anything is pushed.
  const bad = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it on the phone.', '--title', 'A1: One');
  assert.deepEqual([bad.code, bad.err], [1, `--title "A1: One" isn't "<type>(<scope>): <summary>" with the type one of feat, fix, refactor, docs, test, chore, perf, build, ci, style, revert and a lowercase scope or a comma list of them; pass --title "<type>(<scope>): <summary>", at most 100 characters\n`]);
  assert.equal(git(origin, 'branch', '--list', 'me/orch/a1'), '');
  const r = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it on the phone.', '--title', 'feat(board): the work, as one PR');
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes('\nA1: draft PR #100 opened\n'), r.out);
  assert.deepEqual([git(origin, 'rev-parse', 'me/orch/a1'), git(origin, 'rev-parse', 'main')], [git(worktree(), 'rev-parse', 'HEAD'), main]);
  assert.deepEqual(calls(ghDir).find((a) => a[0] === 'pr' && a[1] === 'create'), ['pr', 'create', '--draft', '--repo', 'owner/project', '--base', 'main', '--head', 'me/orch/a1', '--title', 'feat(board): the work, as one PR', '--body', 'Checked it on the phone.']);
  assert.deepEqual([itemOf().prs, itemOf().lane, typeof record().done], [[{ number: 100 }], 'review', 'string']);
  assert.equal(threadOf().at(-1).text, 'Checked it on the phone.');
  assert.equal(fs.existsSync(worktree()), true);
});

// docs/adr/2026-12-02-2210-a-bump-passes-only-a-busy-host-on-every-start.md: without the bump the finish would wait out the test.
test("a bumped task's finish on a GitHub board runs its tests and opens the draft PR on a busy host", async () => {
  const ghDir = path.join(home, 'gh');
  remoteBoard(() => ({ github: 'owner/project' }));
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  assert.equal((await b('item', 'bump', 'w/A1')).code, 0);
  write(at('kickflip', 'machine-state.json'), { state: 'busy', reason: 'load high' });
  const r = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.', '--title', 'feat(board): the work');
  assert.equal(r.code, 0, r.err);
  assert.doesNotMatch(r.out, /host is busy/);
  assert.ok(r.out.includes('\nA1: draft PR #100 opened\n'), r.out);
});

// docs/adr/2026-11-24-0300-a-builder-writes-its-prs-body-by-the-repos-pr-guide.md
test("builder done --body-file is the draft PR's body, apart from --text, the thread's line; on a card whose PR is open it replaces that PR's body", async () => {
  const ghDir = path.join(home, 'gh');
  remoteBoard(() => ({ github: 'owner/project' }));
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  const body = path.join(home, 'pr-body.md');
  fs.writeFileSync(body, '');
  const empty = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.', '--body-file', body);
  assert.deepEqual([empty.code, empty.err], [1, `--body-file ${body} is empty: write the PR's body there\n`]);
  const text = `## Summary\n\n${'A long line of the body. '.repeat(100)}\n\n## Verification\n\nRan it.\n`;
  fs.writeFileSync(body, text);
  const r = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.', '--body-file', body, '--title', 'feat(board): the work');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(calls(ghDir).find((a) => a[0] === 'pr' && a[1] === 'create').slice(9), ['--title', 'feat(board): the work', '--body', text]);
  assert.equal(threadOf().at(-1).text, 'Checked it.');

  // A later build on the card pushes to its open PR; its --body-file replaces the PR's body, and none keeps it.
  commit(worktree(), 'more.txt', 'more\n', 'fix: more\n\nRefs: A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  fs.writeFileSync(body, '## Summary\n\nThe work, fixed.\n');
  const again = await b('builder', 'done', 'w/A1', '--summary', 'Fixed it.', '--text', 'Checked the fix.', '--body-file', body);
  assert.equal(again.code, 0, again.err);
  assert.deepEqual(calls(ghDir).filter((a) => a[0] === 'pr' && a[1] === 'edit'), [['pr', 'edit', '100', '--repo', 'owner/project', '--body', '## Summary\n\nThe work, fixed.\n']]);
  commit(worktree(), 'last.txt', 'last\n', 'fix: last\n\nRefs: A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  assert.equal((await b('builder', 'done', 'w/A1', '--summary', 'Again.', '--text', 'Checked.')).code, 0);
  assert.equal(calls(ghDir).filter((a) => a[0] === 'pr' && a[1] === 'edit').length, 1, 'a done with no --body-file leaves the body');
});

test("a handed-back build keeps its --body-file for builder verified's PR, and verified's own --body-file replaces it", async () => {
  const ghDir = path.join(home, 'gh');
  remoteBoard(() => ({ github: 'owner/project' }));
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  assert.equal((await b('builder', 'call', 'w/A1', 'Kept the old colour')).code, 0);
  const body = path.join(home, 'pr-body.md');
  fs.writeFileSync(body, "## Summary\n\nThe builder's body.\n");
  const handed = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.', '--body-file', body);
  assert.equal(handed.code, 0, handed.err);
  assert.equal(calls(ghDir).some((a) => a[0] === 'pr' && a[1] === 'create'), false);
  fs.rmSync(body);
  const r = await b('builder', 'verified', 'w/A1', '--note', 'Calls hold.', '--title', 'feat(board): the work');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(calls(ghDir).find((a) => a[0] === 'pr' && a[1] === 'create').slice(11), ['--body', "## Summary\n\nThe builder's body.\n"]);
  assert.equal(threadOf().at(-1).text, 'Calls hold.');
});

test("builder verified --body-file replaces the handed-back build's body", async () => {
  const ghDir = path.join(home, 'gh');
  remoteBoard(() => ({ github: 'owner/project' }));
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  assert.equal((await b('builder', 'call', 'w/A1', 'Kept the old colour')).code, 0);
  const body = path.join(home, 'pr-body.md');
  fs.writeFileSync(body, "## Summary\n\nThe builder's body.\n");
  assert.equal((await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.', '--body-file', body)).code, 0);
  fs.writeFileSync(body, "## Summary\n\nThe orchestrator's body.\n");
  const r = await b('builder', 'verified', 'w/A1', '--title', 'feat(board): the work', '--body-file', body);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(calls(ghDir).find((a) => a[0] === 'pr' && a[1] === 'create').slice(11), ['--body', "## Summary\n\nThe orchestrator's body.\n"]);
});

// docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md
test('on a GitHub board, a block holds the PR: builder done opens none while the card is blocked', async () => {
  const ghDir = path.join(home, 'gh');
  const origin = remoteBoard(() => ({ github: 'owner/project' }));
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  assert.equal((await b('item', 'set', 'w/A1', '--blocked-until', 'the API ships')).code, 0);
  const r = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.', '--title', 'feat(board): the work');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, 'A1: ready to land; the board lands it once nothing blocks it (blocked until the API ships), and its outcome comes as its thread line: item thread w/A1\n');
  assert.equal(calls(ghDir).some((a) => a[0] === 'pr' && a[1] === 'create'), false);
  assert.equal(git(origin, 'branch', '--list', 'me/orch/a1'), '');
  assert.equal(itemOf().prs, undefined);
});

// docs/adr/2026-11-21-2333-a-task-can-keep-its-own-pr-base.md
test("a task's own base (item set --base) is where its builder branches from on origin and what its draft PR targets; --base \"\" clears it", async () => {
  const ghDir = path.join(home, 'gh');
  const origin = remoteBoard(() => ({ github: 'owner/project' }));
  git(origin, 'checkout', '--quiet', '-b', 'agent-main');
  commit(origin, 'agent.txt', 'agent code\n', 'agent base');
  const agentTip = git(origin, 'rev-parse', 'agent-main');
  git(origin, 'checkout', '--quiet', 'main');
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  launched('orch', 'w/A1');
  const bad = await b('item', 'set', 'w/A1', '--base', 'not a branch');
  assert.deepEqual([bad.code, bad.err], [1, '--base takes the name of the branch its PR targets\n']);
  const set = await b('item', 'set', 'w/A1', '--base', 'agent-main');
  assert.deepEqual([set.code, set.out], [0, 'A1: base agent-main\n'], set.err);
  assert.equal(itemOf().base, 'agent-main');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  assert.equal(git(worktree(), 'merge-base', 'HEAD', 'refs/remotes/origin/agent-main'), agentTip);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  const r = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.', '--title', 'feat(board): the agent work');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(calls(ghDir).find((a) => a[0] === 'pr' && a[1] === 'create').slice(5, 7), ['--base', 'agent-main']);
  const cleared = await b('item', 'set', 'w/A1', '--base', '');
  assert.deepEqual([cleared.code, cleared.out, itemOf().base], [0, "A1: base cleared, the board's\n", undefined], cleared.err);
});

test('--base is refused on a board that lands in its own folder, where no PR opens', async () => {
  const r = await onOrch('item', 'set', 'w/A1', '--base', 'agent-main');
  assert.deepEqual([r.code, r.err], [1, "--base is for a board whose finish pushes its task's branch (a PR or a remote); this board lands in its own folder\n"]);
  assert.equal(itemOf().base, undefined);
});

test('a finish on a card with no PR recorded moves it to the open PR GitHub already has from its branch, whatever that PR targets, and opens none', async () => {
  const ghDir = path.join(home, 'gh');
  const origin = remoteBoard(() => ({ github: 'owner/project' }));
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  writeOpen(ghDir, 'owner/project', [{ number: 7, headRefName: 'me/orch/a1', isCrossRepository: false }]);
  const r = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.', '--title', 'feat(board): the work');
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes('\nA1: pushed me/orch/a1 to PR #7 and replaced its title\n'), r.out);
  assert.equal(calls(ghDir).filter((a) => a[0] === 'pr' && a[1] === 'create').length, 0);
  assert.deepEqual(calls(ghDir).filter((a) => a[0] === 'pr' && a[1] === 'edit'), [['pr', 'edit', '7', '--repo', 'owner/project', '--title', 'feat(board): the work']]);
  assert.equal(git(origin, 'rev-parse', 'me/orch/a1'), git(worktree(), 'rev-parse', 'HEAD'));
  assert.deepEqual([itemOf().prs, itemOf().lane], [[{ number: 7 }], 'review']);
});

// docs/adr/2026-11-19-1600-a-tasks-pr-is-commented-on-its-ticket.md
test("opening a card's draft PR comments it on the card's GitHub ticket once, the PR title linked, and a push to the open PR comments nothing", async () => {
  const ghDir = path.join(home, 'gh');
  remoteBoard(() => ({ github: 'owner/project' }));
  const { saveBoardSettings } = await import('./store.mjs');
  await saveBoardSettings(site('orch'), { tickets: { source: 'github' } });
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [...wave().items.map((i) => (i.id === 'A1' ? { ...i, ticket: '#7' } : i)), { id: 'T-3', title: 'feat: three', ticket: '#5', prs: [{ number: 6 }] }] });
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  // docs/adr/2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md: the PR's title
  // and body leave the board, so a task key in them is refused, naming what to cite; the title ends with the ticket.
  const bodyFile = path.join(home, 'pr-body.md');
  write(bodyFile, '## Summary\n\nFollows T-3.\n');
  const cited = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked.', '--title', 'feat(board): the work, as one PR', '--body-file', bodyFile);
  assert.deepEqual([cited.code, cited.err], [1, 'the text leaves the board, where a task key means nothing: cite T-3 as owner/project#5, PR owner/project#6. Outside text cites only tickets, PRs and commits\n']);
  assert.equal((await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked.', '--title', 'feat(board): after T-3')).code, 1);
  write(bodyFile, '## Summary\n\nFollows #5.\n');
  const short = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked.', '--title', 'feat(board): the work, as one PR', '--body-file', bodyFile);
  assert.deepEqual([short.code, short.err], [1, 'the text leaves the board, where a short #N can read as another repo\'s: write #5 as owner/project#5\n']);
  write(bodyFile, '## Summary\n\nFollows owner/project#5.\n');
  const r = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked.', '--title', 'feat(board): the work, as one PR', '--body-file', bodyFile);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(calls(ghDir).filter((a) => a[1] === 'create').map((a) => a[a.indexOf('--title') + 1]), ['feat(board): the work, as one PR (owner/project#7)']);
  const [comment] = calls(ghDir).filter((a) => a[1] === 'comment');
  assert.deepEqual(comment.slice(0, 6), ['issue', 'comment', '7', '--repo', 'owner/project', '--body']);
  assert.ok(comment[6].startsWith('PR opened: [feat(board): the work, as one PR (owner/project#7)](https://github.com/owner/project/pull/100)\n') && comment[6].endsWith('<!-- claude-bridge -->'));
  assert.deepEqual(threadOf().filter((m) => m.line === 'ticket-commented').map((m) => [m.line, m.text, m.refs]),
    [['ticket-commented', 'Commented on {ref1} on GitHub', [{ type: 'issue', project: 'owner/project', id: 7 }]]]);
  commit(worktree(), 'more.txt', 'more\n', 'feat: more\n\nRefs: A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  assert.equal((await b('builder', 'done', 'w/A1', '--summary', 'Again.', '--text', 'Checked.')).code, 0);
  assert.equal(calls(ghDir).filter((a) => a[1] === 'comment').length, 1);
});

// [The poll passes over a ticket comment by the id the board records](../docs/adr/2026-12-14-1040-the-poll-passes-over-a-ticket-comment-by-the-id-the-board-records.md)
test("opening a card's draft PR records the id of the comment it posts on the card's Linear ticket, for the poll to pass over", async (t) => {
  const ghDir = path.join(home, 'gh');
  remoteBoard(() => ({ github: 'owner/project' }));
  const world = linearWorld();
  world.issues['ENG-7'] = { team: 'ENG', project: 'proj-audit', state: 's-todo', assignee: null };
  const server = await fakeLinear(world).serve();
  t.after(() => server.close());
  write(at('kickflip', 'secrets.json'), { linear: { key: world.key, workspace: 'Acme', url_key: 'acme', viewer: world.viewer } });
  onHome(t);
  const { saveBoardSettings } = await import('./store.mjs');
  await saveBoardSettings(site('orch'), { tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'proj-audit' } });
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}`, KICKFLIP_LINEAR_URL: server.url };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: wave().items.map((i) => (i.id === 'A1' ? { ...i, ticket: 'ENG-7' } : i)) });
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  const r = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked.', '--title', 'feat(board): the work');
  assert.equal(r.code, 0, r.err);
  const [comment, ...more] = world.issueComments;
  assert.ok(comment.body.startsWith('PR opened: [') && !more.length);
  assert.ok(Object.hasOwn(read(at('kickflip', 'our-posts.json')).linear, comment.id), 'noted as ours for every comment listener');
});

test("a create gh refuses moves the card to the PR GitHub lists open from the branch by then, whatever gh's words", async () => {
  const ghDir = path.join(home, 'gh');
  remoteBoard(() => ({ github: 'owner/project' }));
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  for (const id of ['A1', 'A2']) launched('orch', `w/${id}`);
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  writeOpenedMeanwhile(ghDir, 'owner/project', [{ number: 41, headRefName: 'me/orch/a1', isCrossRepository: false }]);
  const r = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes('draft PR #41 opened'), r.out);
  assert.deepEqual(itemOf().prs.map((p) => p.number), [41]);
});

// [A land GitHub's limit refuses waits for the reset](../docs/adr/2026-12-22-0720-a-land-githubs-limit-refuses-waits-for-the-reset.md)
test("a land GitHub's limit refuses waits for the reset with a grey held line, no fault and no relaunch spent, then opens its PR", async (t) => {
  onHome(t);
  const ghDir = path.join(home, 'gh');
  remoteBoard(() => ({ github: 'owner/project' }));
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'fix: the first commit\n\nRefs: A1');

  const limitFor = (seconds) => {
    const reset = new Date(Math.floor(Date.now() / 1000 + seconds) * 1000);
    writeLimit(ghDir, { graphql: reset.toISOString() });
    return reset;
  };
  // The reset time passes: GitHub answers again, the gate and the stored time are behind.
  const resetPasses = () => {
    fs.rmSync(path.join(ghDir, 'limit.json'));
    fs.rmSync(path.join(home, '.claude', 'kickflip', 'gh-limit.json'));
    const stored = read(at('waves', 'w', 'wave.json'));
    stored.items.find((i) => i.id === 'A1').land.limited = new Date(Date.now() - 1000).toISOString();
    write(at('waves', 'w', 'wave.json'), stored);
  };
  // The server's land pass, its land process run here to its end.
  const lands = [];
  const pass = async () => {
    const found = { held: false, refused: false };
    const items = buildBoard(await readSnapshot(site('orch'), await outsideData(site('orch')), { items: true })).items;
    await launchLanders(site('orch'), items, new Set(), {
      log: () => {},
      launch: () => assert.fail('no agent launches for a rate limit'),
      startLand: async (_site, key) => {
        lands.push(await b('land', 'run', key));
        return { pid: 2 ** 22 + 1, log: 'lander.log' };
      },
    }, found);
    return found;
  };
  const lineKinds = () => threadOf().map((m) => m.line).filter(Boolean);

  const reset = limitFor(3600);
  const done = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(done.code, 0, done.err);
  assert.ok(done.out.includes(`A1: not landed: GitHub rate limited, resets at ${clock(reset)}; the board lands it after that`), done.out);
  assert.deepEqual([itemOf().prs, itemOf().land.state, itemOf().land.limited], [undefined, 'verified', reset.toISOString()]);
  assert.equal(record().rerun, undefined, 'the builder is not resumed');

  assert.equal((await pass()).refused, true, 'the minute check looks again');
  assert.equal(lands.length, 0);
  assert.equal(threadOf().at(-1).text, `Landing held: GitHub rate limited, resets at ${clock(reset)}`);
  assert.equal((await shownCard(site('orch'), 'w/A1')).landLine.tone, 'quiet');

  // The limit still holding when it lands again waits once more, the relaunch unspent.
  resetPasses();
  const later = limitFor(7200);
  await pass();
  assert.equal(itemOf().land.limited, later.toISOString());
  await pass();
  assert.equal(lands.length, 1, 'held until the new reset');

  resetPasses();
  await pass();
  assert.ok(lands.at(-1).out.includes('A1: draft PR #100 opened\n'), lands.at(-1).out + lands.at(-1).err);
  assert.deepEqual(itemOf().prs, [{ number: 100 }]);
  assert.equal(read(site('orch', 'data', 'landers.json'))['w/A1'].relaunched, 0);
  assert.deepEqual(lineKinds().filter((line) => ['gh-limited', 'land-failed', 'exited-twice', 'lander-failed'].includes(line)), []);
});

test("GitHub's secondary limit names no reset, so its refusal of the PR is an ordinary one", async () => {
  const ghDir = path.join(home, 'gh');
  remoteBoard(() => ({ github: 'owner/project' }));
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'fix: the work\n\nRefs: A1');
  writeLimit(ghDir, { secondary: true });
  const r = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(r.code, 1);
  assert.match(r.err, /could not open a draft PR for me\/orch\/a1: .*secondary rate limit/);
  assert.deepEqual([itemOf().land.limited, threadOf().at(-1).line], [undefined, 'land-failed']);
});

// docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md
test("on a GitHub board, builder done on a card whose PR is open force-pushes the rebased branch with a lease, keeps the PR, and records a rebase run's push", async () => {
  const ghDir = path.join(home, 'gh');
  const origin = remoteBoard(() => ({ github: 'owner/project' }));
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  for (const id of ['A1', 'A2']) launched('orch', `w/${id}`);
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  assert.equal((await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.')).code, 0);
  const before = git(origin, 'rev-parse', 'me/orch/a1');

  // main moves on; the board's rebase run (rebase_run, which the server sets) rebases the branch onto it.
  commit(origin, 'other.txt', 'main moved\n', 'main moved');
  const wave = read(at('waves', 'w', 'wave.json'));
  wave.items[0].rebase_run = { pr: 100, base: 'main', conflict: `${before.slice(0, 10)}@main`, at: new Date().toISOString() };
  write(at('waves', 'w', 'wave.json'), wave);
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Rebase')).code, 0);
  git(worktree(), 'fetch', '--quiet', 'origin');
  git(worktree(), 'rebase', '--quiet', 'origin/main');
  const rebased = git(worktree(), 'rev-parse', 'HEAD');

  // Someone else's push since the fetch: the lease refuses, and nothing changes on origin or the card.
  git(origin, 'branch', '-f', 'me/orch/a1', 'main');
  const refused = await b('builder', 'done', 'w/A1', '--text', 'Rebased onto main.');
  assert.equal(refused.code, 1);
  assert.match(refused.err, /could not push me\/orch\/a1 to origin/);
  assert.deepEqual([git(origin, 'rev-parse', 'me/orch/a1'), itemOf().rebased, typeof itemOf().rebase_run], [git(origin, 'rev-parse', 'main'), undefined, 'object']);

  git(origin, 'branch', '-f', 'me/orch/a1', before);
  const r = await b('builder', 'done', 'w/A1', '--text', 'Rebased onto main.');
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes('\nA1: pushed me/orch/a1 to PR #100\n'), r.out);
  assert.equal(git(origin, 'rev-parse', 'me/orch/a1'), rebased);
  assert.equal(calls(ghDir).filter((a) => a[0] === 'pr' && a[1] === 'create').length, 1, 'the PR stays as it is');
  const item = itemOf();
  assert.deepEqual([item.prs, item.lane, item.rebase_run, typeof record().done], [[{ number: 100 }], 'review', undefined, 'string']);
  assert.deepEqual(item.rebased.map(({ at: _, ...r }) => r), [{ from: before, to: rebased, base: 'main', replayed: true }]);
  assert.equal(threadOf().at(-1).text, 'Rebased onto main.');

  // A run's hand-back keeps it through its lander; any other build on the card ends it, so its push isn't a rebase's.
  const again = read(at('waves', 'w', 'wave.json'));
  again.items[0].rebase_run = { pr: 100, base: 'main', conflict: 'x@main', at: new Date().toISOString() };
  write(at('waves', 'w', 'wave.json'), again);
  launched('orch', 'w/A1', 'lander');
  const lander = await b('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Lander');
  assert.equal(lander.code, 0, lander.err);
  assert.equal(typeof itemOf().rebase_run, 'object');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  assert.equal(itemOf().rebase_run, undefined);
});

test('on a plain git remote, builder done pushes the branch and the card waits on the merge', async () => {
  const origin = remoteBoard((dir) => ({ remote: dir }));
  launched('orch', 'w/A1');
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  const r = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes('\nA1: pushed me/orch/a1 for its merge\n'), r.out);
  assert.equal(git(origin, 'rev-parse', 'me/orch/a1'), git(worktree(), 'rev-parse', 'HEAD'));
  assert.deepEqual([itemOf().pushed.branch, typeof record().done], ['me/orch/a1', 'string']);
  // docs/adr/2026-11-03-0223-each-lane-has-one-fixed-order.md: the first arrival in review is kept, however often the push is set again.
  const arrived = itemOf().review_since;
  assert.equal(typeof arrived, 'string');
  assert.equal((await onOrch('item', 'set', 'w/A1', '--pushed', 'me/orch/a1')).code, 0);
  assert.equal(itemOf().review_since, arrived);
});

// docs/adr/2026-11-05-1100-the-hub-board-shows-landing-and-defaults-to-merge.md
test("the hub board's settings default to Merge, prs off, until its owner picks a PR mode; any other board defaults to PRs on", async () => {
  scratchRepo();
  const manifestFile = at('kickflip', 'manifest.json');
  const setOrch = (fields) => {
    const manifest = read(manifestFile);
    manifest.sites.orch = { dir: manifest.sites.orch.dir, port: 1, cmd: manifest.sites.orch.cmd, github: 'owner/project', branch: 'main', local: true, ...fields };
    write(manifestFile, manifest);
  };
  const prs = async () => JSON.parse((await board('--site', 'orch', 'settings')).out).prs;
  setOrch({ hub: true });
  assert.equal(await prs(), false);
  setOrch({});
  assert.equal(await prs(), true);
  setOrch({ hub: true });
  const cfgFile = site('orch', 'board.json');
  write(cfgFile, { ...read(cfgFile), prs: true });
  assert.equal(await prs(), true);
});

// docs/adr/2026-11-05-1100-the-hub-board-shows-landing-and-defaults-to-merge.md: what decides whether the board's cards
// show its reviewers.
test('the hub board opens PRs, and so shows reviewers, only on Draft PR or Ready PR; no other local board ever does', async () => {
  const hub = { github: 'owner/project', local: true, hub: true };
  const local = { github: 'owner/project', local: true };
  assert.deepEqual([{}, { prs: true }, { prs: true, skip_draft: true }].map((cfg) => opensPRs(hub, settingsOf(cfg, hub))), [false, true, true]);
  assert.equal(opensPRs(local, settingsOf({ prs: true }, local)), false);
});

// The hub board builds in its folder, a clone of origin whose main holds a commit origin doesn't have.
const hubBoard = () => {
  const origin = remoteBoard(() => ({ github: 'owner/project', local: true, hub: true }));
  const folder = path.join(home, 'clone');
  commit(folder, 'local.txt', 'only in the folder\n', 'local work');
  return { origin, folder };
};

// docs/adr/2026-11-05-1100-the-hub-board-shows-landing-and-defaults-to-merge.md
test('on Merge, a hub card branches from its folder\'s main and lands there, opening no PR and pushing nothing without Push main', async () => {
  const ghDir = path.join(home, 'gh');
  const { origin, folder } = hubBoard();
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  for (const id of ['A1', 'A2']) launched('orch', `w/${id}`);
  const main = git(origin, 'rev-parse', 'main');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  assert.equal(fs.existsSync(path.join(worktree(), 'local.txt')), true);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  const r = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes('\nA1: landed and done\n'), r.out);
  assert.equal(git(folder, 'show', 'main:work.txt'), 'built');
  assert.equal(git(origin, 'rev-parse', 'main'), main);
  assert.deepEqual([itemOf().lane, itemOf().prs, calls(ghDir).filter((a) => a[0] === 'pr')], ['done', undefined, []]);
});

// docs/adr/2026-11-05-1100-the-hub-board-shows-landing-and-defaults-to-merge.md
test("on Draft PR or Ready PR, a hub card branches from origin's main, and its finish pushes the branch and opens a draft PR holding only the card's commits, leaving main as it was", async () => {
  const ghDir = path.join(home, 'gh');
  const { origin, folder } = hubBoard();
  const titles = { A1: 'feat: one', A2: 'feat: two' };
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: titles.A1, phase: 'ready' }, { id: 'A2', title: titles.A2, phase: 'ready' }] });
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  for (const id of ['A1', 'A2']) launched('orch', `w/${id}`);
  const folderMain = git(folder, 'rev-parse', 'main');
  const originMain = git(origin, 'rev-parse', 'main');
  const finish = async (id) => {
    const tree = at('kickflip', 'worktrees', 'orch', id);
    assert.equal((await b('builder', 'start', `w/${id}`, '--kind', 'build')).code, 0);
    assert.equal(fs.existsSync(path.join(tree, 'local.txt')), false);
    commit(tree, `${id}.txt`, 'built\n', `feat: work\n\nRefs: ${id}`);
    const r = await b('builder', 'done', `w/${id}`, '--summary', 'Built it.', '--text', `Checked ${id}.`);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, new RegExp(`\\n${id}: draft PR #\\d+ opened\\n`));
    const branch = `me/orch/${id.toLowerCase()}`;
    assert.equal(git(origin, 'rev-parse', branch), git(tree, 'rev-parse', 'HEAD'));
    assert.equal(git(origin, 'rev-list', '--count', `main..${branch}`), '1');
    assert.deepEqual(calls(ghDir).filter((a) => a[0] === 'pr').at(-1), ['pr', 'create', '--draft', '--repo', 'owner/project', '--base', 'main', '--head', branch, '--title', titles[id], '--body', `Checked ${id}.`]);
    assert.deepEqual([itemOf(id).lane, itemOf(id).prs?.length], ['review', 1]);
  };
  assert.deepEqual(await b('settings', 'set', 'prs', 'on'), { code: 0, out: 'prs on\n', err: '' });
  await finish('A1');
  // Ready PR opens the same draft; the hub's GitHub check marks it ready once its CI passes.
  assert.equal((await b('settings', 'set', 'skip-draft', 'on')).code, 0);
  await finish('A2');
  assert.deepEqual([git(folder, 'rev-parse', 'main'), git(origin, 'rev-parse', 'main')], [folderMain, originMain]);
});

test('PRs off on a GitHub board needs Push main granted; then a finish lands in the shared clone on main as origin has it, and pushes main', async () => {
  const origin = remoteBoard(() => ({ github: 'owner/project' }));
  git(origin, 'config', 'receive.denyCurrentBranch', 'updateInstead');
  const clone = path.join(home, 'clone');
  const refused = await onOrch('settings', 'set', 'prs', 'off');
  assert.deepEqual([refused.code, refused.err], [1, 'Merge lands each task on main and pushes it, so turn on Push main after a land first\n']);
  write(path.join(clone, '.claude', 'settings.local.json'), { permissions: { allow: ['Bash(git push origin main)'] } });
  write(path.join(clone, '.git', 'info', 'exclude'), '.claude\n');
  assert.deepEqual(await onOrch('settings', 'set', 'prs', 'off'), { code: 0, out: 'prs off\n', err: '' });
  // docs/adr/2026-11-19-1600-a-tasks-pr-is-commented-on-its-ticket.md: the land that pushes main comments the landed commit on the card's ticket.
  const ghDir = path.join(home, 'gh');
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const { saveBoardSettings } = await import('./store.mjs');
  await saveBoardSettings(site('orch'), { tickets: { source: 'github' } });
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: wave().items.map((i) => (i.id === 'A1' ? { ...i, ticket: '#7' } : i)) });
  launched('orch', 'w/A1');
  assert.equal((await boardWith(['--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build'], env)).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  commit(origin, 'later.txt', 'origin moved\n');
  const r = await boardWith(['--site', 'orch', 'builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.'], env);
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes('\n#7: landed and done\n'), r.out);
  const landedSha = git(origin, 'rev-parse', 'main');
  const posted = calls(ghDir).filter((a) => a[1] === 'comment');
  assert.deepEqual(posted.map((a) => a.slice(0, 6)), [['issue', 'comment', '7', '--repo', 'owner/project', '--body']]);
  assert.ok(posted[0][6].startsWith(`Landed on main: [feat: work (owner/project#7)](https://github.com/owner/project/commit/${landedSha})\n`) && posted[0][6].endsWith('<!-- claude-bridge -->'), 'a ticket comment is signed and marked, so the poll never reads it as the owner’s');
  assert.deepEqual(threadOf().filter((m) => m.line === 'ticket-commented').map((m) => m.text), ['Commented on {ref1} on GitHub']);
  assert.ok(r.out.includes('\npushed main to origin\n'), r.out);
  assert.equal(git(origin, 'show', 'main:work.txt'), 'built');
  assert.equal(git(origin, 'show', 'main:later.txt'), 'origin moved');
  assert.deepEqual([itemOf().lane, itemOf().prs], ['done', undefined]);
});
