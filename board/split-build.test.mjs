// [A big build becomes a stack of PRs after it's built](../docs/adr/2026-12-31-2130-a-big-build-becomes-a-stack-of-prs-after-its-built.md)
// A tested build over Split PRs over, from its count to its open stack.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { calls, fakeGh } from '../shared/fake-gh.mjs';
import { stackOpening } from '../shared/card-prs.mjs';
import { setSplitPRsOver } from '../shared/hub-settings.mjs';
import { editItem } from './edit-item.mjs';
import { splitBuild, takeSplit } from './split-build.mjs';
import { openStack } from './stack-open.mjs';
import { builderFile, closeRecord, readRecord } from './runs.mjs';
import { boardWith, boardWorktree, commit, finishWith, git, home, itemOf, launched, onHome, passing, remoteBoard, site, threadOf, write } from './board-fixture.mjs';

const KEY = 'w/A1', BRANCH = 'me/orch/a1';
const ghDir = () => path.join(home, 'gh');
const env = () => ({ PATH: `${fakeGh(ghDir())}:${process.env.PATH}` });
const b = (...args) => boardWith(['--site', 'orch', ...args], env());
const gh = (verb) => calls(ghDir()).filter((a) => a[0] === 'pr' && a[1] === verb);
const after = (args, flag) => args[args.indexOf(flag) + 1];
const long = (word, n) => Array.from({ length: n }, (_, i) => `${word} ${i}\n`).join('');
const PARTS = [{ title: 'feat(board): the store', body: '## Summary\n\nThe store.' }, { title: 'feat(board): the page', body: '## Summary\n\nThe page.' }];

// A build of n lines over two files, committed in its worktree. → {origin, dir, of: the tested commit, from: its base}
async function built(t, n) {
  onHome(t);
  const origin = remoteBoard(() => ({ github: 'owner/project' }));
  launched('orch', KEY);
  assert.equal((await b('builder', 'start', KEY, '--kind', 'build')).code, 0);
  const dir = boardWorktree();
  write(path.join(dir, 'store.txt'), long('store', n / 2));
  commit(dir, 'page.txt', long('page', n / 2), 'feat: work\n\nRefs: A1');
  return { origin, dir, of: git(dir, 'rev-parse', 'HEAD'), from: git(dir, 'merge-base', 'origin/main', 'HEAD') };
}
// The agent's branches over the build: the store, then the page, whose text is the build's unless page gives another.
/** @param {{dir: string, of: string, from: string}} build @param {{page?: string}} [other] */
function branched({ dir, of, from }, { page } = {}) {
  const tree = path.join(home, 'split');
  git(dir, 'worktree', 'add', '--quiet', '-b', `${BRANCH}-part-1`, tree, from);
  git(tree, 'checkout', of, '--', 'store.txt');
  git(tree, 'commit', '--quiet', '-m', 'feat: the store');
  git(tree, 'checkout', '--quiet', '-b', `${BRANCH}-part-2`);
  if (page) write(path.join(tree, 'page.txt'), page); else git(tree, 'checkout', of, '--', 'page.txt');
  git(tree, 'add', '-A');
  git(tree, 'commit', '--quiet', '-m', 'feat: the page');
}
const asked = ({ of, from }) => editItem(site('orch'), KEY, (item) => { item.pr_split = { of, from, branch: BRANCH, lines: 600, agent: 'split-a', at: new Date().toISOString() }; });
// splitBuild, with work done once the board asked for the agent, whose record then closes.
async function split(build, work) {
  const asks = async () => {
    const { agent } = itemOf().pr_split;
    await work(agent);
    await closeRecord(site('orch'), KEY, { agent });
  };
  let did = false;
  const lost = async () => { if (!did) { did = true; await asks(); } return null; };
  return splitBuild(site('orch'), KEY, { dir: build.dir, branch: BRANCH, base: 'main', lost }, { every: 1 });
}
const said = (line) => threadOf().filter((m) => m.line === line).map((m) => m.text);

test('a build at the limit opens one PR and asks for no agent', async (t) => {
  await built(t, 500);
  await setSplitPRsOver(500);
  const r = await finishWith(passing(), { env: env() });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([gh('create').length, itemOf().pr_split, itemOf().stack], [1, undefined, undefined]);
});

test("a build over the limit is split by an agent of its own, and its thread says the count", async (t) => {
  const build = await built(t, 600);
  await setSplitPRsOver(500);
  let record;
  const kept = await split(build, async (agent) => {
    record = await readRecord(await builderFile(site('orch'), KEY, undefined, agent));
    branched(build);
    const file = path.join(home, 'parts.json');
    write(file, { parts: PARTS });
    const done = await b('builder', 'done', KEY, '--agent', agent, '--split-file', file, '--text', 'Two parts.');
    assert.equal(done.code, 0, done.err);
  });
  assert.deepEqual([record.kind, record.writes, kept.parts.map((p) => p.title)], ['helper', true, PARTS.map((p) => p.title)]);
  assert.deepEqual(said('split-started'), ['The build is 600 lines, over 500, so an agent splits it into PRs']);
  assert.equal(git(build.dir, 'rev-parse', 'HEAD'), build.of, 'the tested branch stays as it was');
});

test('a build the agent keeps whole, or never answers for, opens as one PR, and its thread says why', async (t) => {
  const build = await built(t, 600);
  await setSplitPRsOver(500);
  assert.equal(await split(build, (agent) => takeSplit(site('orch'), KEY, agent, { whole: 'It renames one word everywhere' })), null);
  assert.deepEqual(said('split-whole'), ['Kept as one PR of 600 lines: It renames one word everywhere']);
  // Once answered, a later finish of the same build opens it with no second agent.
  const r = await finishWith(passing(), { env: env() });
  assert.equal(r.code, 0, r.err);
  assert.equal(gh('create').length, 1);

  commit(build.dir, 'page.txt', long('page', 310), 'feat: more\n\nRefs: A1');
  assert.equal(await split(build, async () => {}), null);
  assert.match(said('split-whole').at(-1), /the agent splitting it ended without a split$/);
});

test('a split is refused unless its parts build on each other, have a title and body each, and end at the tested files', async (t) => {
  const build = await built(t, 600);
  await asked(build);
  const take = (parts) => takeSplit(site('orch'), KEY, 'split-a', { parts });
  await assert.rejects(take(PARTS), /part 1 has no branch me\/orch\/a1-part-1/);
  branched(build, { page: 'another page\n' });
  await assert.rejects(take(PARTS), /the last part differs from the tested build in page\.txt/);
  await assert.rejects(take([PARTS[0], { ...PARTS[1], body: ' ' }]), /body of part 2 must be non-empty text/);
  await assert.rejects(take([PARTS[0], { ...PARTS[1], title: PARTS[0].title }]), /each part needs a title of its own/);
  git(build.dir, 'branch', '--force', `${BRANCH}-part-1`, build.of);
  await assert.rejects(take(PARTS), /a1-part-2 doesn't build on me\/orch\/a1-part-1/);
  await assert.rejects(takeSplit(site('orch'), KEY, 'main', { parts: PARTS }), /not main/);
  assert.equal(itemOf().pr_split.parts, undefined);
});

test('a finish opens the parts as draft PRs on one task, each on the branch under it, with its place and links in its body', async (t) => {
  const build = await built(t, 600);
  await asked(build);
  branched(build);
  await takeSplit(site('orch'), KEY, 'split-a', { parts: PARTS });
  const r = await finishWith(passing(), { env: env() });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /draft PRs #100, #101 opened as a stack/);
  assert.deepEqual(gh('create').map((a) => [a.includes('--draft'), after(a, '--base'), after(a, '--head'), after(a, '--title')]),
    [[true, 'main', `${BRANCH}-part-1`, PARTS[0].title], [true, `${BRANCH}-part-1`, BRANCH, PARTS[1].title]]);
  const bodies = gh('edit').map((a) => after(a, '--body'));
  assert.match(bodies[1], /^## Summary\n\nThe page\.\n\n## Stack\n\nPart 2 of 2\.[^]*1\. #100\n2\. #101 \(this one\)$/);
  const { prs, stack, lane } = itemOf();
  const tip = (branch) => git(build.origin, 'rev-parse', branch);
  assert.deepEqual([lane, prs, stack], ['review', [{ number: 100 }, { number: 101 }],
    { base: 'main', prs: [{ number: 100, branch: `${BRANCH}-part-1`, on_base: true }, { number: 101, branch: BRANCH, on: tip(`${BRANCH}-part-1`) }] }]);
  assert.equal(git(build.origin, 'diff', build.of, BRANCH), '', "the top branch holds the tested build's files");
  assert.equal(git(build.dir, 'rev-parse', 'HEAD'), tip(BRANCH));
});

test('a finish that stopped partway opens the rest of its stack, with no second PR for a part', async (t) => {
  const build = await built(t, 600);
  await asked(build);
  branched(build);
  await takeSplit(site('orch'), KEY, 'split-a', { parts: PARTS });
  const of = { dir: build.dir, branch: BRANCH, base: 'main', github: 'owner/project', split: itemOf().pr_split, title: 'feat: work', text: 'Checked it.' };
  const before = process.env.PATH;
  t.after(() => { process.env.PATH = before; });
  process.env.PATH = env().PATH;
  // origin refuses the last branch, so nothing opens.
  git(build.origin, 'branch', BRANCH, build.from);
  git(build.origin, 'worktree', 'add', '--quiet', path.join(home, 'held'), BRANCH);
  await assert.rejects(openStack(site('orch'), KEY, of), /could not push me\/orch\/a1 to origin/);
  assert.deepEqual([gh('create').length, itemOf().stack, stackOpening(itemOf())], [0, undefined, true]);
  git(build.origin, 'worktree', 'remove', '--force', path.join(home, 'held'));
  await openStack(site('orch'), KEY, { ...of, split: itemOf().pr_split });
  assert.deepEqual([gh('create').length, itemOf().stack.prs.length, stackOpening(itemOf())], [2, 2, false]);
});
