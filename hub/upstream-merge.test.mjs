// docs/adr/2026-11-30-1300-a-forks-hub-files-a-merge-upstream-task-for-each-new-release.md
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tempDir } from '../shared/temp-dir.mjs';
import { unreadable } from '../shared/test-helpers.mjs';

const home = tempDir('upstream-merge-');
process.env.HOME = home;
const { forkOf, upstreamMerger } = await import('./upstream-merge.mjs');
const { commitRefs } = await import('../board/cards.mjs');

const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
let n = 0;
function repo(name) {
  const dir = path.join(home, `${name}-${n++}`);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '--quiet', '-b', 'main');
  git(dir, 'config', 'user.email', 't@t');
  git(dir, 'config', 'user.name', 't');
  write(path.join(dir, 'package.json'), { version: '0.4.0' });
  git(dir, 'add', '.');
  git(dir, 'commit', '--quiet', '-m', 'chore: start');
  return dir;
}
// A fork's checkout whose upstream remote is a local repo tagged v0.5.0, and the Kickflip Hub board working in it.
function fork() {
  const up = repo('upstream');
  write(path.join(up, 'package.json'), { version: '0.5.0' });
  git(up, 'commit', '--quiet', '-am', 'chore(release): 0.5.0');
  git(up, 'tag', 'v0.5.0');
  const root = repo('checkout');
  git(root, 'remote', 'add', 'upstream', up);
  const dir = path.join(home, `board-${n++}`);
  write(path.join(dir, 'board.json'), { items: 'data/items.json', slug: 'kickflip', tickets: { source: 'none' } });
  write(path.join(dir, 'data/items.json'), { items: [] });
  const manifest = { sites: { 'kickflip-hub': { dir, port: 1, owner: { repo: root }, cmd: [process.execPath, new URL('../board/server.mjs', import.meta.url).pathname] } } };
  return { root, dir, manifest, items: () => read(path.join(dir, 'data/items.json')).items };
}

test('a fork is a checkout whose upstream remote is lovek4d/kickflip and whose origin is not', async () => {
  const root = repo('fork');
  assert.equal(await forkOf(root), false, 'no remotes');
  git(root, 'remote', 'add', 'origin', 'https://github.com/ann/kickflip.git');
  assert.equal(await forkOf(root), false, 'no upstream remote');
  git(root, 'remote', 'add', 'upstream', 'https://github.com/lovek4d/kickflip.git');
  assert.equal(await forkOf(root), true);
  const own = repo('own');
  git(own, 'remote', 'add', 'origin', 'git@github.com:lovek4d/kickflip.git');
  git(own, 'remote', 'add', 'upstream', 'https://github.com/lovek4d/kickflip.git');
  assert.equal(await forkOf(own), false, "upstream's own clone merges nothing");
  const plain = path.join(home, 'npm-install');
  write(path.join(plain, 'package.json'), { version: '0.4.0' });
  assert.equal(await forkOf(plain), false, 'an npm install has no .git');
});

test('with auto update on, a new release fetches its tag and files one ready Merge upstream task, once per version', async () => {
  const { root, dir, manifest, items } = fork();
  const merge = upstreamMerger({ root, manifest: () => manifest, ready: () => true });
  const [first, again] = await Promise.all([merge('0.5.0'), merge('0.5.0')]);
  assert.equal(git(root, 'rev-parse', 'v0.5.0^{commit}').length, 40, 'the tag is fetched into the checkout');
  assert.equal(items().length, 1, 'a tick and a tap at once file one task');
  const [item] = items();
  assert.equal(item.title, 'chore: merge upstream v0.5.0');
  assert.deepEqual([item.lane, item.phase, item.size, item.upstream_merge], ['todo', 'ready', 'large', 'v0.5.0']);
  assert.deepEqual((await commitRefs(dir, `kickflip/${item.id}`)).upstream, { tag: 'v0.5.0', title: 'chore: merge upstream v0.5.0' }, 'the land reads the mark');
  assert.match(fs.readFileSync(path.join(dir, 'data', item.plan), 'utf8'), /^# chore: merge upstream v0\.5\.0\n\n## Original task\nMade by the hub: upstream released v0\.5\.0\n\n## Orchestrator triage\nUpstream .*git merge v0\.5\.0/);
  const key = `kickflip/${item.id}`;
  assert.deepEqual(first, { version: '0.5.0', key, href: `/kickflip-hub/#selectedCard=${encodeURIComponent(key)}` });
  assert.deepEqual(again, first);
  assert.deepEqual(await merge('0.5.0'), first, 'a later check finds the task it filed');
  assert.equal(items().length, 1);
  assert.deepEqual(read(path.join(dir, 'data/upstream-merges.json')), { '0.5.0': { key, at: read(path.join(dir, 'data/upstream-merges.json'))['0.5.0'].at } });
  const again2 = upstreamMerger({ root, manifest: () => manifest, ready: () => true });
  assert.deepEqual(await again2('0.5.0'), first, 'a restarted hub files nothing new for the version');
  assert.equal(items().length, 1);
});

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test("while the record of filed merges can't be read no second task is filed, and the next check finds the first", async () => {
  const { root, dir, manifest, items } = fork();
  const merge = upstreamMerger({ root, manifest: () => manifest, ready: () => true });
  const first = await merge('0.5.0');
  await unreadable(path.join(dir, 'data/upstream-merges.json'), () => assert.rejects(merge('0.5.0'), /upstream-merges\.json can't be read, so this check waits for its next try: EACCES/));
  assert.equal(items().length, 1);
  assert.deepEqual(await merge('0.5.0'), first);
  assert.equal(items().length, 1);
});

test('with auto update off the task waits in Todo for the owner\'s Start', async () => {
  const { root, manifest, items } = fork();
  await upstreamMerger({ root, manifest: () => manifest, ready: () => false })('0.5.0');
  const [item] = items();
  assert.deepEqual([item.lane, item.phase, item.waits_on_owner?.on, item.upstream_merge], ['todo', 'backlog', 'implement', 'v0.5.0']);
});

test('a board working in its own worktree of the checkout gets the task', async () => {
  const { root, manifest, items } = fork();
  const site = manifest.sites['kickflip-hub'];
  const at = path.join(home, 'bases', 'kickflip-hub');
  Object.assign(site, { base: { path: at, branch: 'kickflip/base/kickflip-hub', copy: root, folder: true }, owner: { repo: at } });
  await upstreamMerger({ root, manifest: () => manifest, ready: () => true })('0.5.0');
  assert.deepEqual(items().map((item) => item.upstream_merge), ['v0.5.0']);
});

test('a tag upstream lacks, or no board on the checkout, files nothing and says why', async () => {
  const { root, manifest, items } = fork();
  const merge = upstreamMerger({ root, manifest: () => manifest, ready: () => true });
  await assert.rejects(merge('0.6.0'), /could not fetch v0\.6\.0 from upstream/);
  assert.equal(items().length, 0);
  const none = upstreamMerger({ root, manifest: () => ({ sites: {} }), ready: () => true });
  await assert.rejects(none('0.5.0'), new RegExp(`no board works in ${root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}; run kickflip init --fork`));
});
