import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fakeGh, prView, writePR, writeReviews, writeMerge, writeLimit, calls } from '../shared/fake-gh.mjs';
import { clock } from '../hub/schedule.mjs';
import { fillRefs } from '../shared/refs.mjs';
import { boardWith, bin, home, at, site, write, read, lines, run, board, wave, git, commit, scratchRepo, worktree, land, onOrch, launched, itemOf, threadOf, autoMergeBoard, heldBoard } from './board-fixture.mjs';

// merge of a card's PRs on GitHub, and lands that check and ship a repo's release. board-land.test.mjs keeps the land
// itself: its checks, squash, rebase and refusals.

test("merge squashes a card's PR once GitHub would merge it, with no commit after the approval unexplained and manual steps on the owner's word, and leaves its refusal off the card's thread", async () => {
  autoMergeBoard();
  const dir = path.join(home, 'fake-gh');
  const env = { PATH: `${fakeGh(dir)}:${process.env.PATH}` };
  const merge = (...args) => boardWith(['--site', 'orch', 'merge', ...args], env);
  const thread = () => (fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')) ? lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).map((m) => fillRefs(m.text, m.refs)) : []);
  const merges = () => calls(dir).filter((a) => a[1] === 'merge');
  const approved = (commit) => writeReviews(dir, 7, [{ id: 1, user: { login: 'ann' }, state: 'APPROVED', submitted_at: '2026-11-01T10:00:00Z', commit_id: commit }]);
  write(at('waves', 'w', 'wave.json'), { ...wave(), repo: 'o/r', items: [{ id: 'A1', title: 'One', prs: [{ number: 7 }], lane: 'progress', manual_steps: ['Run the backfill'] }, { id: 'A2', title: 'Two', prs: [{ number: 8 }] }, { id: 'A3', title: 'Three' }] });
  writePR(dir, 7, prView({ failing: ['build'], pending: 1 }));
  assert.deepEqual(await merge('w/A1'), { code: 1, out: '', err: "Not merged: review: review required; failing: build; merge state: blocked; manual steps: merge only on the owner's word, with --confirmed <their message's event id>.\n" });
  assert.deepEqual(thread(), []);
  fs.appendFileSync(site('orch', 'data', 'events.jsonl'), [
    { id: 'e3', ts: '2026-11-01T11:01:00Z', kind: 'item-message', data: { key: 'w/A1', text: 'The backfill ran on prod.' } },
  ].map((e) => JSON.stringify(e) + '\n').join(''));
  writePR(dir, 7, prView({ reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', head: 'bbb' }));
  approved('aaa');
  const after = await merge('w/A1', '--confirmed', 'e3');
  assert.equal(after.code, 1);
  assert.match(after.err, /^Not merged: commits after the approval: pass --after-approval/);
  assert.deepEqual(thread(), []);
  assert.match((await merge('w/A1', '--after-approval', 'Rebased.', '--confirmed', 'The backfill ran on prod.')).err, /--confirmed takes the event id of a message the owner wrote/);
  approved('bbb');
  assert.match((await merge('w/A1', '--after-approval', 'Rebased.', '--confirmed', 'e3')).err, /--after-approval: no commit came after the approval/);
  writePR(dir, 8, prView({ reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN' }));
  assert.match((await merge('w/A2', '--confirmed', 'e3')).err, /--confirmed: w\/A2 has no manual steps/);
  assert.match((await merge('w/A3')).err, /w\/A3 has no PR/);
  writeMerge(dir, 8, { error: 'Pull request is not mergeable: the base branch policy prohibits the merge.' });
  assert.deepEqual(await merge('w/A2'), { code: 1, out: '', err: 'gh pr merge #8 failed: Pull request is not mergeable: the base branch policy prohibits the merge.\n' });
  assert.equal(read(at('waves', 'w', 'wave.json')).items[1].lane, undefined);
  assert.equal(merges().length, 1);
  approved('aaa');
  const done = await merge('w/A1', '--after-approval', 'Only a rebase onto main.', '--confirmed', 'e3');
  assert.equal(done.code, 0, done.err);
  assert.equal(done.out.trim().split('\n').at(-1), 'A1: merged');
  assert.deepEqual(merges().at(-1), ['pr', 'merge', '7', '--repo', 'o/r', '--squash', '--subject', 'feat: the work', '--body', 'Checked it.\n\nCo-Authored-By: Claude <noreply@anthropic.com>']);
  const merged = read(at('waves', 'w', 'wave.json')).items[0];
  assert.deepEqual([merged.lane, merged.prs.map((p) => [p.number, typeof p.merged_at, p.head])], ['done', [[7, 'string', 'bbb']]]);
  // The board's merged line, its line with the owner's words, then the orchestrator's words on the merge as its message.
  assert.deepEqual(thread().slice(-3), ['Merged PR o/r#7', 'Manual steps done on your words: “The backfill ran on prod.”', 'After the approval: Only a rebase onto main.']);
  writePR(dir, 8, prView({ state: 'MERGED' }));
  assert.equal((await merge('w/A2')).code, 0);
  const [already] = lines(site('orch', 'data', 'threads', 'w__A2.jsonl')).slice(-1);
  assert.deepEqual([already.text, already.refs], ['PR {ref1} was already merged', [{ type: 'pr', project: 'o/r', id: 8 }]]);
  assert.equal(merges().length, 2);
});

// docs/adr/2026-10-29-1752-auto-merge-is-a-board-setting-off-by-default.md
test("with the board's auto-merge off, merge refuses a PR naming the setting and runs no gh; on, it merges", async () => {
  const dir = path.join(home, 'fake-gh');
  const env = { PATH: `${fakeGh(dir)}:${process.env.PATH}` };
  const merge = (...args) => boardWith(['--site', 'orch', 'merge', ...args], env);
  heldBoard();
  write(at('waves', 'w', 'wave.json'), { ...wave(), repo: 'o/r', items: [{ id: 'A1', title: 'One', prs: [{ number: 7 }], lane: 'review' }] });
  writePR(dir, 7, prView({ reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN' }));
  assert.deepEqual(await merge('w/A1'), { code: 1, out: '', err: "Not merged: Auto merge is off on this board, so merging w/A1 is the owner's, from its Merge button.\n" });
  assert.deepEqual(calls(dir), []);
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].lane, 'review');
  autoMergeBoard();
  const stored = read(at('waves', 'w', 'wave.json'));
  write(at('waves', 'w', 'wave.json'), { ...stored, items: [{ ...stored.items[0], reviewers_removed_at: '2026-12-31T20:00:00.000Z' }] });
  assert.match((await merge('w/A1')).err, /last reviewer was removed, so its merge is the owner's/, 'nor does it on a task whose last reviewer was removed');
  write(at('waves', 'w', 'wave.json'), stored);
  const merged = await merge('w/A1');
  assert.equal(merged.code, 0, merged.err);
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].lane, 'done');
});

// docs/adr/2026-11-09-1626-gh-refuses-while-githubs-hourly-limit-holds.md
test("while GitHub's limit holds, merge refuses at once with the reset time and says so in the card's thread", async () => {
  autoMergeBoard();
  const dir = path.join(home, 'fake-gh');
  const env = { PATH: `${fakeGh(dir)}:${process.env.PATH}` };
  const merge = (...args) => boardWith(['--site', 'orch', 'merge', ...args], env);
  write(at('waves', 'w', 'wave.json'), { ...wave(), repo: 'o/r', items: [{ id: 'A1', title: 'One', prs: [{ number: 7 }], lane: 'review' }] });
  writePR(dir, 7, prView({ reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN' }));
  const reset = new Date(Math.floor(Date.now() / 1000 + 3600) * 1000);
  writeLimit(dir, { graphql: reset.toISOString() });
  const words = `GitHub rate limited, resets at ${clock(reset)}`;
  assert.deepEqual(await merge('w/A1'), { code: 1, out: '', err: `o/r#7: ${words}\n` });
  const ran = calls(dir).length;
  assert.deepEqual(await merge('w/A1'), { code: 1, out: '', err: `o/r#7: ${words}\n` });
  assert.equal(calls(dir).length, ran, 'a merge under the limit runs no gh');
  assert.deepEqual(lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).map((m) => [m.line, m.text]), [['gh-limited', `Not merged: ${words}`], ['gh-limited', `Not merged: ${words}`]]);
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].lane, 'review');
});

// docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md
test("merge counts commits after the approval as trivial when the board's rebase runs pushed them, and says so", async () => {
  autoMergeBoard();
  const dir = path.join(home, 'fake-gh');
  const env = { PATH: `${fakeGh(dir)}:${process.env.PATH}` };
  const merge = (...args) => boardWith(['--site', 'orch', 'merge', ...args], env);
  const rebased = (...steps) => write(at('waves', 'w', 'wave.json'), { ...wave(), repo: 'o/r', items: [{ id: 'A1', title: 'One', prs: [{ number: 7 }],
    rebased: steps.map(([from, to, replayed = true]) => ({ from, to, base: 'main', replayed, at: '2026-11-05T10:00:00Z' })) }] });
  writePR(dir, 7, prView({ reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', head: 'ccc' }));
  writeReviews(dir, 7, [{ id: 1, user: { login: 'ann' }, state: 'APPROVED', submitted_at: '2026-11-01T10:00:00Z', commit_id: 'aaa' }]);
  rebased(['zzz', 'ccc']);
  assert.match((await merge('w/A1')).err, /^Not merged: commits after the approval/, "a run that didn't start from the approved commit isn't the only change");
  rebased(['aaa', 'bbb'], ['bbb', 'ccc', false]);
  assert.match((await merge('w/A1')).err, /^Not merged: commits after the approval/, 'a run that added commits of its own made no rebase-only push');
  rebased(['aaa', 'bbb'], ['bbb', 'ccc']);
  const done = await merge('w/A1');
  assert.equal(done.code, 0, done.err);
  assert.deepEqual(lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).slice(-2).map((m) => [m.kind ?? null, fillRefs(m.text, m.refs)]), [['hub', 'Merged PR o/r#7'], [null, "After the approval: only the board's rebase onto main."]]);
});

test("merge takes every PR on a card across repos in its order, refusing while any open one isn't ready and leaving a merged or closed one be", async () => {
  autoMergeBoard();
  const dir = path.join(home, 'fake-gh');
  const env = { PATH: `${fakeGh(dir)}:${process.env.PATH}` };
  const merge = (...args) => boardWith(['--site', 'orch', 'merge', ...args], env);
  const merges = () => calls(dir).filter((a) => a[1] === 'merge').map((a) => `${a[4]}#${a[2]}`);
  const thread = (id) => lines(site('orch', 'data', 'threads', `w__${id}.jsonl`)).map((m) => fillRefs(m.text, m.refs));
  const ready = prView({ reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN' });
  write(at('waves', 'w', 'wave.json'), { ...wave(), repo: 'o/r', items: [
    { id: 'A1', title: 'Two repos', prs: [{ number: 6 }, { repo: 'o/site', number: 1 }] },
    { id: 'A2', title: 'One left', prs: [{ repo: 'o/site', number: 2 }, { number: 9 }, { number: 10 }] },
    { id: 'A3', title: 'All in', prs: [{ number: 11 }, { repo: 'o/site', number: 3 }] },
  ] });
  writePR(dir, 'o/r#6', ready);
  writePR(dir, 'o/site#1', prView({ isDraft: true, failing: ['build'] }));
  const refused = await merge('w/A1');
  assert.equal(refused.code, 1);
  assert.equal(refused.err, 'Not merged: o/site#1 it is a draft; o/site#1 review: review required; o/site#1 failing: build; o/site#1 merge state: blocked.\n');
  assert.deepEqual(merges(), []);
  writePR(dir, 'o/site#1', ready);
  const done = await merge('w/A1');
  assert.equal(done.code, 0, done.err);
  assert.deepEqual(merges(), ['o/r#6', 'o/site#1']);
  const merged = read(at('waves', 'w', 'wave.json')).items[0];
  assert.deepEqual([merged.lane, merged.prs.map((p) => typeof p.merged_at)], ['done', ['string', 'string']]);
  assert.equal(thread('A1').at(-1), 'Merged PRs o/r#6, o/site#1');
  writePR(dir, 'o/site#2', prView({ state: 'MERGED' }));
  writePR(dir, 'o/r#9', prView({ state: 'CLOSED' }));
  writePR(dir, 'o/r#10', ready);
  assert.equal((await merge('w/A2')).code, 0);
  assert.deepEqual(merges().slice(2), ['o/r#10']);
  assert.equal(thread('A2').at(-1), 'Merged PR o/r#10');
  writePR(dir, 'o/r#11', ready);
  writePR(dir, 'o/site#3', ready);
  writeMerge(dir, 'o/site#3', { error: 'Base branch was modified.' });
  assert.deepEqual(await merge('w/A3'), { code: 1, out: '', err: 'gh pr merge o/site#3 failed: Base branch was modified. (merged #11 before it)\n' });
  assert.equal(read(at('waves', 'w', 'wave.json')).items[2].lane, undefined);
  writePR(dir, 'o/r#11', prView({ state: 'MERGED' }));
  writePR(dir, 'o/site#3', prView({ state: 'CLOSED' }));
  assert.equal((await merge('w/A3')).code, 0);
  assert.equal(thread('A3').at(-1), 'PR o/r#11 was already merged');
});

// docs/adr/2026-11-16-0200-a-repos-kickflip-release-replaces-lands-tag-release.md
test('land refuses a release task in a repo with no .kickflip/release, landing and tagging nothing', async () => {
  const repo = scratchRepo();
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'chore(release): A1', phase: 'ready' }] });
  commit(repo, 'package.json', JSON.stringify({ name: 'x', version: '0.1.0' }) + '\n', 'chore(release): 0.1.0');
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  const main = git(repo, 'rev-parse', 'main');

  launched('orch', 'w/A1');
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(at('kickflip', 'worktrees', 'orch', 'A1'), 'package.json', JSON.stringify({ name: 'x', version: '0.2.0' }) + '\n', 'chore(release): 0.2.0\n\nRefs: A1');
  const refused = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(refused.code, 1);
  assert.match(refused.err, /^land: "chore\(release\): 0\.2\.0" is a release\. This board has no \.kickflip\/release in the repo and none in kickflip, so land can't ship it\. Offer the owner a task that writes one \(board\.mjs script set release\), block this task on it, and land again\n/);
  assert.equal(git(repo, 'rev-parse', 'main'), main, 'nothing landed');
  assert.equal(git(repo, 'tag', '--list'), '', 'land makes no tag of its own');
});

// docs/adr/2026-11-16-0200-a-repos-kickflip-release-replaces-lands-tag-release.md
test("a repo's .kickflip/release replaces land's release: check before landing refuses it, and ship runs after main reaches origin while Run release script is on", async () => {
  const repo = scratchRepo();
  const ids = ['A1', 'A2', 'A3', 'A4'];
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: ids.map((id) => ({ id, title: `chore(release): ${id}`, phase: 'ready' })) });
  const origin = path.join(home, 'origin.git');
  git(home, 'init', '--quiet', '--bare', origin);
  git(repo, 'remote', 'add', 'origin', origin);
  const calls = path.join(home, 'release-calls.log');
  write(path.join(repo, '.kickflip', 'release'), [
    '#!/bin/sh',
    `echo "$1 $2 $3" >> ${calls}`,
    'case "$1 $2" in',
    '  "check 9.9.9") echo "9.9.9 is not ready" >&2; exit 3;;',
    '  "ship 0.9.0") echo "registry said no" >&2; exit 1;;',
    'esac',
    'echo "$1 ok"',
  ].join('\n') + '\n');
  fs.chmodSync(path.join(repo, '.kickflip', 'release'), 0o755);
  write(path.join(repo, 'package.json'), { name: 'x', private: true });
  git(repo, 'add', '-A');
  git(repo, 'commit', '--quiet', '-m', 'build: release script');
  git(repo, 'push', '--quiet', 'origin', 'main');
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  const allow = (...rules) => write(path.join(repo, '.claude', 'settings.local.json'), { permissions: { allow: rules } });
  write(path.join(repo, '.git', 'info', 'exclude'), '.claude\n');
  allow('Bash(.kickflip/release *)');
  const release = async (id, version) => {
    launched('orch', `w/${id}`);
    assert.equal((await onOrch('builder', 'start', `w/${id}`, '--kind', 'build')).code, 0);
    commit(at('kickflip', 'worktrees', 'orch', id), 'CHANGELOG.md', `${version}\n`, `chore(release): ${version}\n\n- feat: work\n\nRefs: ${id}`);
    return await onOrch('builder', 'done', `w/${id}`, '--summary', 'Built it.', '--text', 'Checked it.');
  };
  const called = () => fs.readFileSync(calls, 'utf8').trim().split('\n');

  const shipped = await release('A1', '0.7.0');
  assert.equal(shipped.code, 0, shipped.err);
  const landed = git(repo, 'rev-parse', 'main');
  assert.ok(shipped.out.includes('\npushed main to origin\nshipped release 0.7.0 with .kickflip/release\nship ok\n'), shipped.out);
  assert.deepEqual(called(), [`check 0.7.0 ${landed}`, `ship 0.7.0 ${landed}`]);
  const pushLines = lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).map((m) => m.text).filter((t) => /to origin/.test(t));
  assert.deepEqual(pushLines, ['Fast-forwarded and pushed main to origin, shipped release 0.7.0'], 'one line on the task for the push and its release');
  assert.equal(git(repo, 'tag', '--list'), '', 'land makes no tag of its own');
  // docs/adr/2026-11-18-0200-a-release-card-waits-in-in-review-until-its-release-is-published.md: the landed release
  // card keeps its release, which holds it in In Review until the owner's Done, its ticket open.
  const held = itemOf('A1');
  assert.deepEqual([held.lane, held.release.version, held.release.tag, held.release.state, held.release.pkg], ['done', '0.7.0', 'v0.7.0', 'publishing', 'x']);
  assert.match(held.release.since, /^\d{4}-\d{2}-\d{2}T/);

  const refused = await release('A2', '9.9.9');
  assert.equal(refused.code, 1);
  assert.match(refused.err, /^land: "chore\(release\): 9\.9\.9" is a release, and \.kickflip\/release check refused it:\n\.kickflip\/release check exited 3\n9\.9\.9 is not ready\n/);
  assert.equal(git(repo, 'rev-parse', 'main'), landed, 'nothing landed');
  assert.deepEqual(called().slice(2).map((c) => c.split(' ').slice(0, 2).join(' ')), ['check 9.9.9']);
  fs.rmSync(calls);

  const failed = await release('A3', '0.9.0');
  assert.equal(failed.code, 0, failed.err);
  const head = git(repo, 'rev-parse', 'main');
  assert.ok(failed.out.includes(`\npushed main to origin\nlanded, but release 0.9.0 didn't ship: .kickflip/release ship exited 1\nregistry said no\nrun .kickflip/release ship 0.9.0 ${head} in ${repo}\n`), failed.out);
  assert.equal(itemOf('A3').lane, 'done');
  assert.match(threadOf('A3').at(-1).text, /^Merged, but release 0\.9\.0 didn't reach origin: \.kickflip\/release ship exited 1/);
  fs.rmSync(calls);

  allow();
  const waiting = await release('A4', '1.0.0');
  assert.equal(waiting.code, 0, waiting.err);
  assert.ok(waiting.out.includes(`\npushed main to origin\nrelease 1.0.0 waits while Run release script is off; turn it on in Board Settings, then run .kickflip/release ship 1.0.0 ${git(repo, 'rev-parse', 'main')} in ${repo}\n`), waiting.out);
  assert.deepEqual(called().map((c) => c.split(' ')[0]), ['check'], 'ship waits on the box');
  // A release the orchestrator ships by hand is watched as one land shipped.
  // docs/adr/2026-11-21-2349-a-failed-ticket-move-is-retried-on-the-hubs-poll-and-an-untagged-release-offers-its-tag.md:
  // with the box off the card reads untagged and its thread offers the check and ship as a Run card.
  assert.equal(itemOf('A4').release.state, 'untagged');
  const offer = threadOf('A4').at(-1);
  assert.match(offer.text, /^1\.0\.0 merged but isn't tagged: Run release script is off/);
  const sha = git(repo, 'rev-parse', 'main');
  assert.equal(offer.script.body, `cd '${repo}' && git fetch -q origin && '.kickflip/release' check 1.0.0 ${sha} && '.kickflip/release' ship 1.0.0 ${sha}\n`);
  assert.equal(itemOf('A2').release, undefined);
  // The owner's Done closes a release card, its release gone.
  const owner = spawnSync(process.execPath, ['--input-type=module', '-e', `import { recordOwnerTap } from ${JSON.stringify(path.join(path.dirname(bin('x')), '..', 'store.mjs'))}; await recordOwnerTap(${JSON.stringify(site('orch'))}, 'card-done', { key: 'w/A1' });`],
    { encoding: 'utf8', env: { ...process.env, HOME: home } });
  assert.equal(owner.status, 0, owner.stderr);
  assert.deepEqual([itemOf('A1').lane, itemOf('A1').release], ['done', undefined]);
});

// docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md
test("a board checks a release with the repo's .kickflip/release until kickflip holds one, which then checks and ships it", async () => {
  const repo = scratchRepo();
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: ['A1', 'A2'].map((id) => ({ id, title: `chore(release): ${id}`, phase: 'ready' })) });
  const origin = path.join(home, 'origin.git');
  git(home, 'init', '--quiet', '--bare', origin);
  git(repo, 'remote', 'add', 'origin', origin);
  write(path.join(repo, '.kickflip', 'release'), '#!/bin/sh\necho "the repo script ran" >&2\nexit 9\n');
  fs.chmodSync(path.join(repo, '.kickflip', 'release'), 0o755);
  write(path.join(repo, 'package.json'), { name: 'x', private: true });
  git(repo, 'add', '-A');
  git(repo, 'commit', '--quiet', '-m', 'build: repo release script');
  git(repo, 'push', '--quiet', 'origin', 'main');
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  write(path.join(repo, '.claude', 'settings.local.json'), { permissions: { allow: ['Bash(.kickflip/release *)'] } });
  write(path.join(repo, '.git', 'info', 'exclude'), '.claude\n');
  const release = async (id, version) => {
    launched('orch', `w/${id}`);
    assert.equal((await onOrch('builder', 'start', `w/${id}`, '--kind', 'build')).code, 0);
    commit(at('kickflip', 'worktrees', 'orch', id), 'CHANGELOG.md', `${version}\n`, `chore(release): ${version}\n\nRefs: ${id}`);
    return await onOrch('builder', 'done', `w/${id}`, '--summary', 'Built it.', '--text', 'Checked it.');
  };

  const refused = await release('A1', '0.7.0');
  assert.equal(refused.code, 1);
  assert.match(refused.err, /^land: "chore\(release\): 0\.7\.0" is a release, and \.kickflip\/release check refused it:\n\.kickflip\/release check exited 9\nthe repo script ran\n/);

  const calls = path.join(home, 'kickflip-release.log');
  write(path.join(home, 'release.sh'), `#!/bin/sh\necho "$1 $2 $3 $(pwd)" >> ${calls}\necho "$1 ok"\n`);
  const saved = await onOrch('script', 'set', 'release', '--file', path.join(home, 'release.sh'));
  const script = saved.out.match(/^saved (.+)$/m)[1];
  assert.ok(script.startsWith(at('kickflip', 'repos', '.scripts') + path.sep), script);
  assert.deepEqual(read(path.join(repo, '.claude', 'settings.local.json')).permissions.allow, [`Bash(${script} *)`], 'Run release script stays on, for the script that runs now');
  const shipped = await onOrch('land', 'w/A1', '--text', 'Checked it.');
  assert.equal(shipped.code, 0, shipped.err);
  const landed = git(repo, 'rev-parse', 'main');
  assert.ok(shipped.out.includes(`\npushed main to origin\nshipped release 0.7.0 with ${script}\nship ok\n`), shipped.out);
  const ran = fs.readFileSync(calls, 'utf8').trim().split('\n');
  assert.deepEqual(ran.map((l) => l.split(' ').slice(0, 3).join(' ')), [`check 0.7.0 ${landed}`, `ship 0.7.0 ${landed}`]);
  assert.equal(fs.realpathSync(ran[1].split(' ')[3]), fs.realpathSync(repo), 'ship runs in the repo checkout');
});

// docs/adr/2026-11-04-2320-a-merge-tap-waits-its-turn-to-land.md,
// docs/adr/2026-11-18-0200-a-release-card-waits-in-in-review-until-its-release-is-published.md
test("a Merge tap's finish that joins a release card's land returns once that land records its landed commit, though the release holds the card in In Review, and lands nothing again", async (t) => {
  const repo = scratchRepo();
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'chore(release): A1', phase: 'ready' }] });
  write(path.join(repo, '.kickflip', 'release'), '#!/bin/sh\necho "$1 ok"\n');
  fs.chmodSync(path.join(repo, '.kickflip', 'release'), 0o755);
  write(path.join(repo, 'package.json'), { name: 'x', private: true });
  git(repo, 'add', '-A');
  git(repo, 'commit', '--quiet', '-m', 'build: release script');
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  launched('orch', 'w/A1');
  const started = await onOrch('builder', 'start', 'w/A1', '--kind', 'build');
  assert.equal(started.code, 0, started.err);
  commit(at('kickflip', 'worktrees', 'orch', 'A1'), 'CHANGELOG.md', '0.7.0\n', 'chore(release): 0.7.0\n\nRefs: A1');
  const before = git(repo, 'rev-parse', 'main');
  const old = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = old; });
  const { finishCard } = await import('./finish.mjs');
  const { cardName } = await import('./cards.mjs');
  const { closeCard } = await import('./close.mjs');
  // Another finish of the card is landing: its marker, held by this live process. Once the tap's finish joins it, that
  // land records its commit and the card's release, and ends.
  const marker = at('kickflip', 'landing', encodeURIComponent(await cardName(site('orch'), 'w/A1')));
  write(marker, { pid: process.pid, at: new Date().toISOString() });
  const watch = fs.watch;
  let landed;
  t.mock.method(fs, 'watch', (file, ...rest) => {
    const watcher = watch(file, ...rest);
    if (file === marker && !landed) {
      landed = closeCard(site('orch'), 'w/A1', 'land', { landed: 'f'.repeat(40), release: { version: '0.7.0', pkg: 'x' }, text: 'Landed.' })
        .then(() => fs.rmSync(marker));
    }
    return watcher;
  });
  const joined = await finishCard(site('orch'), 'w/A1', { text: 'Built it.', merge: true });
  await landed;
  assert.equal(joined.said, 'landed by the land it joined');
  assert.equal(git(repo, 'rev-parse', 'main'), before, 'the joiner landed nothing');
  assert.deepEqual([itemOf('A1').lane, itemOf('A1').landed_sha, itemOf('A1').release.state], ['done', 'f'.repeat(40), 'publishing']);
});
