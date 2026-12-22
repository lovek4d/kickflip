import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boardWith, home, at, site, write, read, lines, board, wave, question, git, commit, scratchRepo, stubTests, worktree, boardWorktree, land, branches, onOrch, addEvents } from './board-fixture.mjs';

// [Each land behaviour is tested at one seam](../docs/adr/2026-12-22-0620-each-land-behaviour-is-tested-at-one-seam.md)
// The land command: its arguments, refusals and printed lines, the repo and branch a board's land goes to, and one real
// land end to end with the node test runner. land.test.mjs holds what a land does to the branch and main.

// docs/adr/2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md
test("a ticketed card lands with its ticket ending the subject and Refs for it and its related cards' tickets; a message citing a task key is refused, naming what to cite", async () => {
  const repo = scratchRepo();
  const { saveBoardSettings } = await import('./store.mjs');
  await saveBoardSettings(site('orch'), { tickets: { source: 'github' } });
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [
    { id: 'A1', title: 'feat: one', phase: 'ready', ticket: '#7', related: ['T-3'] },
    { id: 'T-3', title: 'feat: three', ticket: '#9' },
    { id: 'T-4', title: 'feat: four', related: ['A1'] },
    { id: 'T-5', title: 'feat: five' },
  ] });
  write(site('orch', 'data', 'done-archive.json'), { cards: [{ key: 'w/T-2', file: 'w', item: { id: 'T-2', title: 'fix: two', lane: 'done', ticket: '#6' } }] });
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  const main = git(repo, 'rev-parse', 'main');
  commit(boardWorktree(), 'work.txt', 'built\n', 'feat(board): work\n\nFollows T-2, as T-5 began.\n\nRefs: #7');
  const cited = await onOrch('land', 'w/A1', '--text', 'Checked.');
  assert.equal(cited.code, 1);
  assert.match(cited.err, /^land: commit \w+ "feat\(board\): work \(#7\)" the text leaves the board, where a task key means nothing: cite T-2 as #6; leave T-5 out, as it never left the board\. Outside text cites only tickets, PRs and commits; reword it to the commit standard and land again\n$/);
  assert.equal(git(repo, 'rev-parse', 'main'), main);
  git(boardWorktree(), 'commit', '--quiet', '--amend', '-m', 'feat(board): work\n\nFollows #6.\n\nRefs: #7\nCo-Authored-By: X');
  const r = await onOrch('land', 'w/A1', '--text', 'Checked.');
  assert.equal(r.code, 0, r.err);
  assert.equal(git(repo, 'log', '-1', '--format=%B', 'main').trim(), 'feat(board): work (#7)\n\nFollows #6.\n\nRefs: #7\nRefs: #9\nCo-Authored-By: X');
});

test('a land whose suite fails prints each failure and the full output it saved, leaving main and the worktree as they were', async () => {
  const repo = scratchRepo({ nodeTests: true });
  assert.equal((await board('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  const main = git(repo, 'rev-parse', 'main');
  commit(worktree(), 'bad.test.mjs', "import test from 'node:test';\ntest('fixture suite', async (t) => {\n  await t.test('bad fixture', () => { throw new Error('fixture error\\nsecond error line\\nthird error line\\nfourth error line'); });\n});\n");
  commit(worktree(), 'other.test.mjs', "import test from 'node:test';\ntest('other failing fixture', () => { console.error('fixture stderr'); throw new Error('other fixture error'); });\n");
  commit(worktree(), 'crash.test.mjs', "throw new Error('fixture module crash');\n");
  const failing = await land();
  assert.equal(failing.code, 1);
  assert.match(failing.err, /tests failed in .* \(4 failing\); nothing landed/);
  assert.match(failing.err, /fixture suite > bad fixture/);
  assert.match(failing.err, /other failing fixture/);
  assert.match(failing.err, /other fixture error/);
  assert.match(failing.err, /Error: fixture module crash/);
  assert.ok(failing.err.includes(path.join(worktree(), 'crash.test.mjs')));
  assert.ok(failing.err.includes(path.join(worktree(), 'other.test.mjs')));
  assert.ok(failing.err.includes(path.join(worktree(), 'bad.test.mjs')));
  assert.match(failing.err, /fixture error\n.*second error line\n.*third error line/);
  assert.doesNotMatch(failing.err, /fourth error line/);
  const log = failing.err.match(/Full test output: (.+)\n/)?.[1];
  assert.ok(log);
  assert.equal(path.dirname(log), at('kickflip', 'logs'));
  const tap = fs.readFileSync(log, 'utf8');
  assert.match(tap, /^TAP version 13\n/);
  assert.match(tap, /not ok .*bad fixture/);
  assert.match(tap, /fourth error line/);
  assert.match(tap, /fixture stderr/);
  assert.equal(git(worktree(), 'status', '--porcelain'), '');
  assert.equal(git(repo, 'rev-parse', 'main'), main);
  assert.ok(fs.existsSync(worktree()));
  assert.ok(branches(repo).includes('A1'));
});

test("a local board, or one with no GitHub repo or git remote, branches from its own folder's local branch and lands there, never kickflip's clone", async () => {
  scratchRepo();
  const project = path.join(home, 'local-project');
  fs.mkdirSync(project);
  git(project, 'init', '--quiet', '-b', 'main');
  git(project, 'config', 'user.name', 'Test');
  git(project, 'config', 'user.email', 'test@example.com');
  stubTests(project);
  commit(project, 'project.txt', 'pushed');
  git(project, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(project, 'update-ref', 'refs/remotes/origin/develop', 'HEAD');
  commit(project, 'landed.txt', 'only on local main');
  const setOrch = (fields) => {
    const manifest = read(at('kickflip', 'manifest.json'));
    manifest.sites.orch = { dir: manifest.sites.orch.dir, port: 1, cmd: manifest.sites.orch.cmd, ...fields };
    write(at('kickflip', 'manifest.json'), manifest);
  };
  const reset = () => { git(project, 'worktree', 'remove', '--force', boardWorktree()); git(project, 'branch', '--quiet', '-D', 'me/orch/a1'); };
  for (const fields of [{ owner: { repo: project } }, { github: 'owner/project', branch: 'main', local: true, owner: { repo: project } }]) {
    setOrch(fields);
    const r = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--worktree');
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(read(at('waves', 'w', 'agents', 'A1.json')).worktree, { path: boardWorktree(), branch: 'me/orch/a1', repo: project });
    assert.equal(git(boardWorktree(), 'rev-parse', 'HEAD'), git(project, 'rev-parse', 'main'));
    reset();
  }

  setOrch({});
  const none = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--worktree');
  assert.deepEqual([none.code, none.err], [1, '/orch has no folder recorded for its session; rejoin it from its repo folder\n']);

  setOrch({ owner: { repo: project } });
  fs.rmSync(at('waves', 'w', 'agents'), { recursive: true });
  git(project, 'worktree', 'add', '--quiet', '-b', 'A1', boardWorktree(), 'main');
  commit(boardWorktree(), 'card.txt', 'card', 'feat: task\n\nRefs: A1');
  const landed = await boardWith(['land', 'w/A1', '--site', 'orch', '--text', 'Checked.']);
  assert.equal(landed.code, 0, landed.err);
  assert.match(landed.out, new RegExp(`main fast-forwarded to \\w+ in ${project}`));
  assert.equal(fs.readFileSync(path.join(project, 'card.txt'), 'utf8'), 'card');
});

test('a local board whose recorded branch is trunk branches from trunk and lands there, refusing while its folder is on another branch, naming trunk', async () => {
  scratchRepo();
  const project = path.join(home, 'trunk-project');
  fs.mkdirSync(project);
  git(project, 'init', '--quiet', '-b', 'trunk');
  git(project, 'config', 'user.name', 'Test');
  git(project, 'config', 'user.email', 'test@example.com');
  stubTests(project);
  commit(project, 'project.txt', 'trunk');
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch = { dir: manifest.sites.orch.dir, port: 1, cmd: manifest.sites.orch.cmd, local: true, branch: 'trunk', owner: { repo: project } };
  write(at('kickflip', 'manifest.json'), manifest);
  const started = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--worktree');
  assert.equal(started.code, 0, started.err);
  assert.equal(git(boardWorktree(), 'rev-parse', 'HEAD'), git(project, 'rev-parse', 'trunk'));
  commit(boardWorktree(), 'card.txt', 'card', 'feat: task\n\nRefs: A1');

  git(project, 'switch', '--quiet', '-c', 'feature');
  const landTrunk = () => boardWith(['land', 'w/A1', '--site', 'orch', '--text', 'Checked.']);
  const refused = await landTrunk();
  assert.deepEqual([refused.code, refused.err], [1, `${project} is on feature, not trunk; switch it to trunk (git -C ${project} switch trunk) and land again\n`]);

  git(project, 'switch', '--quiet', 'trunk');
  commit(project, 'moved.txt', 'trunk moved');
  const moved = git(project, 'rev-parse', '--short', 'trunk');
  const landed = await landTrunk();
  assert.equal(landed.code, 0, landed.err);
  const tip = git(project, 'rev-parse', '--short', 'trunk');
  assert.deepEqual(landed.out.trim().split('\n').slice(1, 5), [`rebased me/orch/a1 onto trunk (${moved})`, 'testing with .kickflip/test, handed trunk', '.kickflip/test passed: no tests here', `trunk fast-forwarded to ${tip} in ${project}`]);
  assert.equal(fs.readFileSync(path.join(project, 'card.txt'), 'utf8'), 'card');
  assert.equal(git(project, 'rev-parse', 'trunk~1'), git(project, 'rev-parse', moved));
});

// docs/adr/2026-11-15-2221-new-server-code-waits-behind-a-restart-row-and-restarts-itself-once-idle.md: the lines are the
// whole of what a land of server code does, no restart among them.
test('land rebases onto a moved main, fast-forwards main, and removes the worktree and branch', async () => {
  const repo = scratchRepo({ nodeTests: true });
  assert.equal((await board('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(worktree(), 'board/server.mjs', '2\n');
  commit(worktree(), 'hub/hub.mjs', "import { a } from '../shared/lib.mjs';\n// 2\n");
  commit(repo, 'shared/notes.md', 'b\n');
  const moved = git(repo, 'rev-parse', '--short', 'main');
  const r = await land();
  assert.equal(r.code, 0, r.err);
  const main = git(repo, 'rev-parse', '--short', 'main');
  assert.deepEqual(r.out.trim().split('\n'), [
    `rebased A1 onto main (${moved})`, 'testing every test file, as board/server.mjs reaches no test', 'tests passed: 1',
    `main fast-forwarded to ${main} in ${repo}`,
    `worktree removed: ${worktree()}`, 'branch deleted: A1',
  ]);
  assert.equal(git(repo, 'rev-parse', 'main~1'), git(repo, 'rev-parse', moved));
  assert.equal(git(repo, 'log', '-1', '--format=%B', 'main').trim(), 'change board/server.mjs');
  assert.equal(fs.readFileSync(path.join(repo, 'board', 'server.mjs'), 'utf8'), '2\n');
  assert.equal(fs.existsSync(worktree()), false);
  assert.equal(git(repo, 'for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/kickflip'), 'refs/heads/main');
});

test('land on --site needs --text, refuses before landing what closing would refuse, and closes the card as done once it lands', async () => {
  const repo = scratchRepo();
  assert.equal((await board('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(worktree(), 'shared/notes.md', 'b\n', 'feat: notes\n\nRefs: A1');
  const landOn = (...more) => boardWith(['land', 'w/A1', '--site', 'orch', ...more]);
  assert.equal((await landOn()).code, 2);
  write(site('orch', 'data', 'owner.json'), { topics: [], items: [question('q1', { topic: 'item:w/A1' })] });
  const main = git(repo, 'rev-parse', 'main');
  const open = await landOn('--text', 'Checked on the phone.');
  assert.equal(open.code, 1);
  assert.match(open.err, /^land: w\/A1 has an open question q1 with no answer yet/);
  assert.equal(git(repo, 'rev-parse', 'main'), main);
  addEvents({ id: 'answer-q1', ts: '2026-10-23T11:00:00Z', kind: 'owner-answer', data: { id: 'q1', choice: 'A' } });
  const r = await landOn('--text', 'Checked on the phone.');
  assert.equal(r.code, 0, r.err);
  assert.notEqual(git(repo, 'rev-parse', 'main'), main);
  assert.deepEqual(r.out.trim().split('\n').slice(-2), ['A1: landed and done', 'resolved: q1']);
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].lane, 'done');
  assert.equal(lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).at(-1).text, 'Checked on the phone.');
  assert.ok(lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).some((m) => m.kind === 'status' && m.phase === 'landing'), 'the finish itself sets the landing phase');
});

test('land --owner-step lands the code and leaves the card open on its owner step and its check; a blank step or a bad check is refused before landing', async () => {
  const repo = scratchRepo();
  assert.equal((await board('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(worktree(), 'shared/notes.md', 'b\n', 'feat: notes\n\nRefs: A1');
  const landOn = (...more) => boardWith(['land', 'w/A1', '--site', 'orch', '--text', 'Checked on the phone.', ...more]);
  const main = git(repo, 'rev-parse', 'main');
  assert.deepEqual([(await landOn('--owner-step', ' ')).code, (await landOn('--owner-step', ' ')).err], [1, '--owner-step must be non-empty text\n']);
  assert.equal(git(repo, 'rev-parse', 'main'), main);
  const badCheck = await landOn('--owner-step', 'Tag the first release', '--check', 'tag nowhere v*');
  assert.deepEqual([badCheck.code, badCheck.err], [1, `--check tag <owner/repo> <pattern>: "nowhere" isn't a GitHub repo such as owner/name\n`]);
  assert.equal(git(repo, 'rev-parse', 'main'), main);
  const r = await landOn('--owner-step', 'Tag the first release', '--check', 'tag o/r v*');
  assert.equal(r.code, 0, r.err);
  assert.notEqual(git(repo, 'rev-parse', 'main'), main);
  assert.equal(r.out.trim().split('\n').at(-1), 'A1: landed; waits on the owner step "Tag the first release"');
  const item = read(at('waves', 'w', 'wave.json')).items[0];
  assert.deepEqual([item.lane, item.owner_step, item.owner_check.check], ['done', 'Tag the first release', 'tag o/r v*']);
  assert.equal(lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).at(-1).text, 'Checked on the phone.');
});

test("builder done on a card whose PR link a reviewer has goes through with nothing queued for Slack, and review updated is gone", async () => {
  write(at('waves', 'w', 'wave.json'), { ...wave(), repo: 'o/r', items: [{ id: 'A1', title: 'One', lane: 'review', prs: [{ number: 7 }] }] });
  const slackRecord = { 'o/r#7': { links: { Ann: { channel: 'D1', ts: '1.1', reactions: [] } }, replies: [] } };
  write(site('orch', 'data', 'pr-slack.json'), slackRecord);
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch')).code, 0);
  const updated = await board('builder', 'done', 'w/A1', '--site', 'orch', '--owner-step', 'Tag it', '--updated', 'limits reset per key');
  assert.notEqual(updated.code, 0);
  assert.match(updated.err, /--updated/);
  const done = await board('builder', 'done', 'w/A1', '--site', 'orch', '--owner-step', 'Tag it');
  assert.equal(done.code, 0, done.err);
  assert.deepEqual(read(site('orch', 'data', 'pr-slack.json')), slackRecord);
  assert.notEqual((await board('review', 'updated', 'w/A1', '--site', 'orch', '--text', 'x')).code, 0);
});

test('builder done --owner-step records the step on the card, and refuses one on a card already closed, naming land', async () => {
  const items = (extra) => write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'review', prs: [{ number: 7 }], ...extra }] });
  items({});
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch')).code, 0);
  const done = await board('builder', 'done', 'w/A1', '--site', 'orch', '--owner-step', 'Tag the first release');
  assert.equal(done.code, 0, done.err);
  assert.equal(done.out.trim(), 'A1: builder done; owner step "Tag the first release"');
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].owner_step, 'Tag the first release');
  items({ lane: 'done', closed_at: '2026-11-01T10:00:00Z' });
  const late = await board('builder', 'done', 'w/A1', '--site', 'orch', '--owner-step', 'Tag it');
  assert.deepEqual([late.code, late.err], [1, 'w/A1 is already Done, so its ticket closed; an owner step goes on the command that finishes the task: land --owner-step, or item set --owner-step or builder done before the merge\n']);
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].owner_step, undefined);
});

// docs/adr/2026-11-04-2308-an-owner-step-can-carry-a-code-check.md
test('builder done --check attaches a named check to the owner step, refusing one without the step or with bad arguments', async () => {
  const items = (extra) => write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'review', prs: [{ number: 7 }], ...extra }] });
  const item = () => read(at('waves', 'w', 'wave.json')).items[0];
  items({});
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch')).code, 0);
  const alone = await board('builder', 'done', 'w/A1', '--site', 'orch', '--check', 'npm kickflip 0.3.*');
  assert.equal(alone.code, 2);
  assert.match(alone.err, /--check goes with --owner-step/);
  const shell = await board('builder', 'done', 'w/A1', '--site', 'orch', '--owner-step', 'Tag a release', '--check', 'sh -c "rm -rf ~"');
  assert.equal(shell.code, 1);
  assert.match(shell.err, /^--check has no check "sh"; it takes tag <owner\/repo> <pattern>/);
  assert.equal(item().owner_step, undefined);
  const done = await board('builder', 'done', 'w/A1', '--site', 'orch', '--owner-step', 'Tag a release', '--check', 'npm  kickflip 0.3.*');
  assert.equal(done.code, 0, done.err);
  assert.deepEqual([item().owner_step, item().owner_check.check], ['Tag a release', 'npm kickflip 0.3.*']);
  assert.ok(Date.parse(item().owner_check.since) <= Date.now());
});

test('item set --check changes or removes the check on a card waiting on its owner step, clearing a broken mark, and refuses a card with no step', async () => {
  const items = (extra) => write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'done', closed_at: '2026-11-01T10:00:00Z', ...extra }] });
  const item = () => read(at('waves', 'w', 'wave.json')).items[0];
  items({});
  const none = await board('item', 'set', 'w/A1', '--site', 'orch', '--check', 'npm kickflip 0.3.*');
  assert.deepEqual([none.code, none.err], [1, `--check goes with an owner step, which w/A1 doesn't have: pass --owner-step "<the step>" with it on builder done or land\n`]);
  const since = '2026-11-04T10:00:00.000Z';
  items({ owner_step: 'Publish it', owner_check: { check: 'npm kickflip 0.3.*', since, broken: 'npm view failed: E404' } });
  const again = await board('item', 'set', 'w/A1', '--site', 'orch', '--check', 'npm kickflip 0.3.*');
  assert.equal(again.code, 0, again.err);
  assert.equal(again.out.trim(), 'A1: check npm kickflip 0.3.*');
  assert.deepEqual(item().owner_check, { check: 'npm kickflip 0.3.*', since });
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--check', 'tag o/r v0.3.*')).code, 0);
  assert.equal(item().owner_check.check, 'tag o/r v0.3.*');
  assert.notEqual(item().owner_check.since, since);
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--check', '')).code, 0);
  assert.deepEqual([item().owner_step, item().owner_check], ['Publish it', undefined]);
});

test("land refuses while a builder record on the card has unverified judgment calls, naming builder verified, and lands once they're verified", async () => {
  const repo = scratchRepo();
  assert.equal((await board('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  assert.equal((await board('builder', 'start', 'w/A1', '--agent', 'fix')).code, 0);
  assert.equal((await board('builder', 'call', 'w/A1', '--agent', 'fix', 'Kept the old name')).code, 0);
  commit(worktree(), 'shared/notes.md', 'b\n');
  const main = git(repo, 'rev-parse', 'main');
  const refused = await land();
  assert.deepEqual([refused.code, refused.err], [1, 'land: w/A1 has judgment calls nobody verified yet; check them with builder calls w/A1 --agent fix, then run builder verified w/A1 --agent fix\n']);
  assert.equal(git(repo, 'rev-parse', 'main'), main);
  assert.equal((await board('builder', 'verified', 'w/A1', '--agent', 'fix')).code, 0);
  const r = await land();
  assert.equal(r.code, 0, r.err);
  assert.notEqual(git(repo, 'rev-parse', 'main'), main);
});

// docs/adr/2026-11-16-1930-test-repos-run-no-background-git-maintenance.md
test('a commit in a scratch repo starts no background git maintenance, so a copy of the repo never meets its lock', () => {
  assert.equal(git(scratchRepo(), 'config', '--get', 'maintenance.auto'), 'false');
});

test('item set --owner-step puts a step on a card before its merge and refuses one on a Done card', async () => {
  const items = (extra) => write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'review', prs: [{ number: 7 }], ...extra }] });
  items({});
  const set = await board('item', 'set', 'w/A1', '--site', 'orch', '--owner-step', 'Tag the first release');
  assert.equal(set.code, 0, set.err);
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].owner_step, 'Tag the first release');
  items({ lane: 'done', closed_at: '2026-11-01T10:00:00Z' });
  const late = await board('item', 'set', 'w/A1', '--site', 'orch', '--owner-step', 'Tag it');
  assert.equal(late.code, 1);
  assert.match(late.err, /already Done/);
});
