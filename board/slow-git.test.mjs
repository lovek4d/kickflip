// [A server that would wait on a command throws](../docs/adr/2026-12-26-1230-a-server-that-would-wait-on-a-command-throws.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tempDir } from '../shared/temp-dir.mjs';
import { shAwaits, shWrites, written } from '../shared/test-helpers.mjs';

const home = fs.realpathSync(tempDir('slow-git-'));
process.env.HOME = home;
const { keepPRBody, keptPRBody } = await import('./kept-pr-body.mjs');
const { mainCheckout } = await import('./brief.mjs');
const { glossaryOf } = await import('./main-tree.mjs');
const { hasReleaseScript } = await import('./release.mjs');
const { repoOf } = await import('./test-limits.mjs');
const { launchRun } = await import('./headless.mjs');
const { markStopped } = await import('./start-turn.mjs');
const { forkOf } = await import('../hub/upstream-merge.mjs');
const { registerMergeDrivers } = await import('../shared/merge-drivers.mjs');

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const repo = path.join(home, 'repo');
const git = (...args) => execFileSync('/usr/bin/git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
write(path.join(repo, 'GLOSSARY.md'), 'words\n');
write(path.join(repo, '.kickflip', 'release'), '#!/bin/sh\n');
write(path.join(repo, 'scripts', 'merge-ceilings.mjs'), '');
git('init', '--quiet', '-b', 'main');
git('add', '-A');
git('commit', '--quiet', '-m', 'first');
git('switch', '--quiet', '-c', 'task');
git('commit', '--quiet', '--allow-empty', '-m', 'the task');

const site = path.join(home, 'site');
write(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', slug: 'w', items: 'data/items.json' }));
write(path.join(home, '.claude', 'kickflip', 'manifest.json'), JSON.stringify({ sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], owner: { repo } } } }));
write(path.join(site, 'data', 'items.json'), JSON.stringify({ items: [{ id: 'A1', title: 'A', lane: 'progress' }] }));
write(path.join(site, 'data', 'agents', 'A1.json'), JSON.stringify({ label: 'Builder', kind: 'build', started: '2026-12-26T10:00:00.000Z', worktree: { path: repo, branch: 'task', repo } }));

// Each path of a server that asks git, with what it answers.
/** @type {Record<string, [() => Promise<any>, any]>} */
const asks = {
  "a kept PR body": [async () => { await keepPRBody(site, 'w/A1', 'Body'); return keptPRBody(site, 'w/A1'); }, 'Body'],
  "a brief's glossary": [() => glossaryOf(repo, 'main'), 'GLOSSARY.md'],
  "a brief's memory folder": [() => mainCheckout(repo), repo],
  'the look for a release script': [() => hasReleaseScript(repo, 'main', site), true],
  "a test limit's repo": [() => repoOf(path.join(home, 'no-board'), repo), repo],
  'the look for a fork': [() => forkOf(repo), false],
  "a worktree's merge driver": [() => registerMergeDrivers(repo), true],
};

// git first on PATH: a call whose arguments hold words answers only once this process has called release(), so a call that
// held the process would never end. → {reached(): a promise that such a call runs, release()}
function slowGit(t, words) {
  const bin = tempDir('slow-git-bin-');
  const gate = path.join(bin, 'gate');
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in *'${words}'*) ${shWrites(`${gate}.reached`, 'yes')}; ${shAwaits(gate)};; esac\nexec /usr/bin/git "$@"\n`, { mode: 0o755 });
  const { PATH } = process.env;
  process.env.PATH = `${bin}:${PATH}`;
  const release = () => fs.writeFileSync(gate, '');
  t.after(() => { release(); process.env.PATH = PATH; });
  return { reached: () => written(`${gate}.reached`), release };
}

for (const [name, [ask, answer]] of Object.entries(asks)) {
  test(`${name} waits for a slow git without holding its process`, async (t) => {
    const slow = slowGit(t, '');
    const asked = ask();
    let answered = false;
    asked.then(() => { answered = true; }, () => {});
    await new Promise(setImmediate);
    assert.equal(answered, false);
    slow.release();
    assert.deepEqual(await asked, answer);
  });
}

test("a resume's handoff waits for a slow git without holding its process, and a stop meanwhile still ends the resume", async (t) => {
  const prompts = [];
  const launch = async ({ prompt }) => { prompts.push(prompt); return { pid: process.pid, sessionId: 's1', log: path.join(home, 'agent.log') }; };
  const resume = () => launchRun(site, { key: 'w/A1' }, { handoff: { why: 'unblocked', cap: 150_000 }, launch });
  const stopped = slowGit(t, 'log --oneline');
  const first = resume();
  // A resume that fails before its handoff says why here.
  await Promise.race([first, stopped.reached()]);
  await markStopped(site, 'w/A1', 'build');
  stopped.release();
  assert.deepEqual([await first, prompts], [{ runEnded: true }, []]);
});
