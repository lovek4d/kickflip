// What a tick reads and runs to know each task's newest commit (try-worktree.mjs worktreesOf, worktreeCommits).
import './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { unreadable } from '../shared/test-helpers.mjs';
import { clock, commit, fakeRelays, git, listing, manager, manifest, repo, setManager, setScript, site, start, state, tick, tryManager, worktree, write } from './try-fixture.mjs';

const agents = () => path.join(site, 'data', 'agents');
// A record saved as the board saves one, by a rename.
const save = (name, record) => {
  write(path.join(agents(), `${name}.tmp`), record);
  fs.renameSync(path.join(agents(), `${name}.tmp`), path.join(agents(), name));
};
const card = () => state().cards['w/A1'];
const settled = async () => { await tick(); await manager.settled(); };
// The git commands a manager runs in the card's worktree.
function counted() {
  const asked = [];
  const run = listing([]);
  setManager(tryManager({ now: () => clock, log() {}, run: (command, args, options) => {
    if (command === 'git' && args[1] === worktree) asked.push(args.slice(2).join(' '));
    return run(command, args, options);
  } }));
  return asked;
}
// The agents folder last changed long ago for what follows, so what is made of it is kept.
const later = (t) => { const now = Date.now; t.mock.method(Date, 'now', () => now() + 60_000); };
// The item file reads, agents folder listings and record reads made through fs, once counting starts.
function reads(t) {
  const seen = [];
  for (const [api, names] of /** @type {[any, string[]][]} */ ([[fsp, ['readFile', 'readdir']], [fs, ['readFileSync', 'readdirSync']]])) {
    for (const name of names) {
      const real = api[name];
      t.mock.method(api, name, function (file, ...rest) { seen.push(String(file)); return real.call(this, file, ...rest); });
    }
  }
  return () => {
    const now = seen.splice(0);
    return { items: now.filter((f) => f === path.join(site, 'data', 'items.json')).length, listings: now.filter((f) => f === agents()).length, records: now.filter((f) => path.dirname(f) === agents()).length };
  };
}

test('a commit, an amend, a rebase and a reset in the worktree each show at the next tick, and a tick with none asks git nothing', async () => {
  const asked = counted();
  const seen = async (what) => {
    await settled();
    assert.equal(card().head, git(worktree, 'rev-parse', 'HEAD'), what);
    const at = [card().head, card().ahead];
    asked.length = 0;
    for (let n = 0; n < 5; n++) await settled();
    assert.deepEqual(asked, [], `nothing moved since ${what}`);
    assert.deepEqual([card().head, card().ahead], at);
    return card().ahead;
  };
  assert.equal(await seen('the first look'), 0);
  write(path.join(worktree, 'one'), 'one');
  commit(worktree, 'one');
  assert.equal(await seen('a commit'), 1);
  git(worktree, 'commit', '--quiet', '--amend', '-m', 'one, amended');
  assert.equal(await seen('an amend'), 1);
  write(path.join(repo, 'main-moves'), 'main');
  commit(repo, 'main moves');
  git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(worktree, 'rebase', '--quiet', 'origin/main');
  assert.equal(await seen('a rebase'), 1);
  git(worktree, 'reset', '--quiet', '--hard', 'HEAD~1');
  assert.equal(await seen('a reset'), 0);
});

test('a base branch that takes the task’s commits leaves it no changes, though its worktree didn’t move, its refs packed or not', async () => {
  write(path.join(worktree, 'one'), 'one');
  const head = commit(worktree, 'one');
  await settled();
  assert.equal(card().ahead, 1);
  git(repo, 'update-ref', 'refs/remotes/origin/main', head);
  await settled();
  assert.equal(card().ahead, 0);
  git(repo, 'update-ref', 'refs/remotes/origin/main', `${head}~1`);
  git(repo, 'pack-refs', '--all');
  await settled();
  assert.equal(card().ahead, 1);
});

test('a worktree whose log git doesn’t keep is asked for its commit each tick', async () => {
  git(repo, 'config', 'core.logAllRefUpdates', 'false');
  fs.rmSync(path.resolve(worktree, git(worktree, 'rev-parse', '--git-dir'), 'logs'), { recursive: true });
  await settled();
  write(path.join(worktree, 'one'), 'one');
  const head = commit(worktree, 'one');
  await settled();
  assert.equal(card().head, head);
});

test('a tick reads the item file and lists the agents folder as often for hundreds of open tasks as for one, and nothing once neither moved', async (t) => {
  later(t);
  const count = reads(t);
  await settled();
  const one = count();
  assert.deepEqual([one.listings, one.records], [1, 1]);
  await settled();
  const still = count();
  assert.deepEqual([still.listings, still.records], [0, 0]);
  write(path.join(site, 'data', 'items.json'), { items: [{ id: 'A1' }, ...Array.from({ length: 300 }, (_, n) => ({ id: `B${n}` }))] });
  await settled();
  assert.deepEqual(count(), { items: still.items, listings: 1, records: 0 });
  await settled();
  assert.deepEqual(count(), still, 'open tasks with no worktree add no read');
  assert.deepEqual(Object.keys(state().cards), ['w/A1']);
});

test('a task given a worktree is looked at on the next tick, by its newest record or its own item', async (t) => {
  later(t);
  await settled();
  const second = path.join(path.dirname(worktree), `${path.basename(worktree)}-second`);
  const third = `${second}-too`;
  for (const [dir, branch] of [[second, 'second'], [third, 'third']]) git(repo, 'worktree', 'add', '--quiet', '-b', branch, dir);
  save('A2@build.json', { started: '2026-02-01', worktree: { path: second, repo } });
  write(path.join(site, 'data', 'items.json'), { items: [{ id: 'A1' }, { id: 'A2' }, { id: 'A3', worktree: { path: third, repo } }] });
  await settled();
  assert.deepEqual(Object.keys(state().cards).sort(), ['w/A1', 'w/A2', 'w/A3']);
});

test('a record that can’t be read stops no serve, and is logged', { skip: process.getuid?.() === 0 && 'root reads any file' }, async (t) => {
  fakeRelays(t);
  const lines = [];
  setManager(tryManager({ now: () => clock, answers: async () => true, log: (line) => lines.push(line) }));
  setScript("console.log('port 32123'); setInterval(() => {}, 1000);");
  await start();
  await manager.settled();
  save('A1.json', { worktree: { path: worktree, repo }, label: 'Builder' });
  await unreadable(path.join(agents(), 'A1.json'), settled);
  assert.ok(lines.some((line) => /^try \/orch: A1\.json can't be read, so its tasks’ worktrees aren’t known/.test(line)), lines.join('\n'));
  assert.ok(manager.lookup('orch', 'A1', { manifest }), 'its build is still up');
  await settled();
  assert.ok(manager.lookup('orch', 'A1', { manifest }));
});
