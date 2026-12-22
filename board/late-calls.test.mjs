// A judgment call recorded once a build's finish is under way holds the finish for the orchestrator's check
// ([A land checks for judgment calls again before main moves](../docs/adr/2026-12-20-1750-a-land-checks-for-judgment-calls-again-before-main-moves.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { calls, fakeGh } from '../shared/fake-gh.mjs';
import { holdingTestSlot } from './land-queue.mjs';
import { at, boardWith, boardWorktree as worktree, commit, git, heldBoard, home, itemOf, launched, onHome, read, record, remoteBoard, scratchRepo, site, write } from './board-fixture.mjs';

const runsFile = () => path.join(home, 'test-runs');
const testRuns = () => (fs.existsSync(runsFile()) ? fs.readFileSync(runsFile(), 'utf8').length : 0);

const localBoard = () => {
  const repo = scratchRepo();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  return repo;
};
// A1's build on the orch board, its one commit a test that counts its runs and, given during, records that call on
// A1's record as it runs.
/** @param {{during?: string, kind?: string, env?: Record<string, string>}} [opts] */
async function built({ during, kind, env } = {}) {
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'late.test.mjs', `import test from 'node:test';
import fs from 'node:fs';
test('late', () => {
  fs.appendFileSync(${JSON.stringify(runsFile())}, '.');
  const call = ${JSON.stringify(during ? { kind, text: during } : null)};
  if (!call) return;
  const file = ${JSON.stringify(at('waves', 'w', 'agents', 'A1.json'))};
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...record, calls: [{ at: new Date().toISOString(), ...call }] }));
});
`, 'feat: work\n\nRefs: A1');
  const done = () => b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  return { b, done };
}
// The finish handed the build back: its record closed so, its card with no land, and the orchestrator's Verify wait up.
async function handedBack(r, next = "Verify the builder's judgment calls") {
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes(`handed back: Next "${next}"\n`), r.out);
  assert.deepEqual([itemOf().lane, itemOf().land, itemOf().next, typeof record().done, typeof record().handed_back, record().verified],
    ['progress', undefined, next, 'string', 'string', undefined]);
  const { builtCards } = await import('./snapshot.mjs');
  assert.deepEqual((await builtCards(site('orch'))).get('w/A1').waits.map((w) => w.kind), ['calls']);
}

test('a call recorded while a land waits for its turn to test holds the land, and builder verified lands it without testing again', async (t) => {
  onHome(t);
  const repo = localBoard();
  const main = git(repo, 'rev-parse', 'main');
  const { b, done } = await built();
  let release;
  const ahead = holdingTestSlot('#9', () => new Promise((resolve) => { release = resolve; }));
  // The land's ask joins the queue behind #9's run: the call is recorded there, and #9's run ends.
  const { renameSync } = fs;
  const mocked = t.mock.method(fs, 'renameSync', (from, to) => {
    renameSync(from, to);
    if (!String(to).includes('landtest.queue')) return;
    mocked.mock.restore();
    write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), calls: [{ at: new Date().toISOString(), text: 'Kept the old name' }] });
    release();
  });
  const r = await done();
  await ahead;
  assert.ok(fs.readFileSync(site('orch', 'data', 'threads', 'w__A1.jsonl'), 'utf8').includes('"line":"test-waiting"'), 'the land waited');
  await handedBack(r);
  assert.deepEqual([git(repo, 'rev-parse', 'main'), testRuns()], [main, 1]);

  const verified = await b('builder', 'verified', 'w/A1');
  assert.equal(verified.code, 0, verified.err);
  assert.deepEqual([itemOf().lane, testRuns()], ['done', 1]);
  assert.notEqual(git(repo, 'rev-parse', 'main'), main);
});

test("a call recorded while a land's tests run holds the land, a question naming its own Next", async (t) => {
  onHome(t);
  const repo = localBoard();
  const main = git(repo, 'rev-parse', 'main');
  const { done } = await built({ during: 'Question: keep the old name?', kind: 'question' });
  await handedBack(await done(), "Answer the builder's questions");
  assert.deepEqual([git(repo, 'rev-parse', 'main'), testRuns()], [main, 1]);
  assert.deepEqual(itemOf().past_lands.map((l) => [l.times.map((t) => t.end), l.tries.length]), [[['handed-back'], 1]], 'its land and its try stay on the card');
});

test("a call recorded while a land's tests run is still owed its check when they fail on main too", async (t) => {
  onHome(t);
  const repo = localBoard();
  write(path.join(repo, 'shared', 'list.mjs'), "export const bad = ['old'];\n");
  commit(repo, 'scan.test.mjs', "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { bad } from './shared/list.mjs';\ntest('scan', () => { assert.deepEqual(bad, []); });\n", 'test: scan');
  const { done } = await built({ during: 'Kept the old name' });
  // The scan reads this file, so the change reaches it and it fails here differently than on main.
  commit(worktree(), 'shared/list.mjs', "export const bad = ['old', 'new'];\n", 'feat: more\n\nRefs: A1');
  await handedBack(await done());
});

test("with Auto-merge off, a call recorded while the tests run holds the build back from the owner's Merge", async (t) => {
  onHome(t);
  localBoard();
  heldBoard();
  const { done } = await built({ during: 'Kept the old name' });
  await handedBack(await done());
  assert.equal(itemOf().merge_ready, undefined);
});

test('on a GitHub board, a call recorded while the tests run opens no PR and pushes nothing, and builder verified opens it without testing again', async (t) => {
  onHome(t);
  const ghDir = path.join(home, 'gh');
  const origin = remoteBoard(() => ({ github: 'owner/project' }));
  const { b, done } = await built({ during: 'Kept the old name', env: { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` } });
  const opened = () => fs.existsSync(ghDir) && calls(ghDir).some((a) => a[0] === 'pr' && a[1] === 'create');
  await handedBack(await done());
  assert.deepEqual([git(origin, 'branch', '--list', 'me/orch/a1'), opened()], ['', false]);

  const verified = await b('builder', 'verified', 'w/A1');
  assert.equal(verified.code, 0, verified.err);
  assert.deepEqual([opened(), itemOf().lane, testRuns()], [true, 'review', 1]);
});
