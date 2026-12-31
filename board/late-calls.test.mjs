// A judgment call recorded once a build's finish is under way holds the finish for the orchestrator's check
// ([A land checks for judgment calls again before main moves](../docs/adr/2026-12-20-1750-a-land-checks-for-judgment-calls-again-before-main-moves.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { calls, fakeGh } from '../shared/fake-gh.mjs';
import { holdingTurn } from './turn-line.mjs';
import { at, boardWith, boardWorktree as worktree, commit, failingOnMain, finishWith, git, heldBoard, home, itemOf, launched, onHome, passing, read, record, remoteBoard, scratchRepo, site, write } from './board-fixture.mjs';

const localBoard = () => {
  const repo = scratchRepo();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  return repo;
};
// A1's build on the orch board, one commit on its branch. → its builder verified
async function built(env) {
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  return { verify: () => b('builder', 'verified', 'w/A1') };
}
// The call text recorded on A1's record.
const calling = (text, kind) => () => write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), calls: [{ at: new Date().toISOString(), text, ...(kind ? { kind } : {}) }] });
// The finish handed the build back: its record closed so, its card with no land, and the orchestrator's Verify wait up.
async function handedBack(r, next = "Verify the builder's judgment calls") {
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes(`handed back: Next "${next}"\n`), r.out);
  assert.deepEqual([itemOf().lane, itemOf().land, itemOf().next, typeof record().done, typeof record().handed_back, record().verified],
    ['progress', undefined, next, 'string', 'string', undefined]);
  const { builtCards } = await import('./snapshot.mjs');
  assert.deepEqual((await builtCards(site('orch'))).get('w/A1').waits.map((w) => w.kind), ['calls']);
}
// builder verified finished the build without running the repo's tests again.
function finishedUntested(r) {
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes('was tested on main as it is now; not testing it again'), r.out);
  assert.doesNotMatch(r.out, /testing with/);
}

test('a call recorded while a land waits for its turn to test holds the land, and builder verified lands it without testing again', async (t) => {
  onHome(t);
  const repo = localBoard();
  const main = git(repo, 'rev-parse', 'main');
  const { verify } = await built();
  const began = Promise.withResolvers();
  const over = Promise.withResolvers();
  const ahead = holdingTurn('#9', () => { began.resolve(null); return over.promise; });
  await began.promise;
  // The land waits behind #9's run once it watches that run's file: the call is recorded there, and #9's run ends.
  const { watch } = fs;
  const mocked = t.mock.method(fs, 'watch', (file, ...rest) => {
    if (String(file).includes('landtest.running')) {
      mocked.mock.restore();
      calling('Kept the old name')();
      over.resolve(null);
    }
    return watch(file, ...rest);
  });
  let runs = 0;
  const r = await finishWith(passing(() => { runs++; }));
  await ahead;
  assert.ok(fs.readFileSync(site('orch', 'data', 'threads', 'w__A1.jsonl'), 'utf8').includes('"line":"test-waiting"'), 'the land waited');
  await handedBack(r);
  assert.deepEqual([git(repo, 'rev-parse', 'main'), runs], [main, 1]);

  finishedUntested(await verify());
  assert.equal(itemOf().lane, 'done');
  assert.notEqual(git(repo, 'rev-parse', 'main'), main);
});

test("a call recorded while a land's tests run holds the land, a question naming its own Next", async (t) => {
  onHome(t);
  const repo = localBoard();
  const main = git(repo, 'rev-parse', 'main');
  await built();
  await handedBack(await finishWith(passing(calling('Question: keep the old name?', 'question'))), "Answer the builder's questions");
  assert.equal(git(repo, 'rev-parse', 'main'), main);
  assert.deepEqual(itemOf().past_lands.map((l) => [l.times.map((t) => t.end), l.tries.length]), [[['handed-back'], 1]], 'its land and its try stay on the card');
});

test("a call recorded while a land's tests run is still owed its check when they fail on main too", async (t) => {
  onHome(t);
  localBoard();
  await built();
  await handedBack(await finishWith(failingOnMain(['scan.test.mjs'], { same: false, during: calling('Kept the old name') })));
});

test("with Auto-merge off, a call recorded while the tests run holds the build back from the owner's Merge", async (t) => {
  onHome(t);
  localBoard();
  heldBoard();
  await built();
  await handedBack(await finishWith(passing(calling('Kept the old name'))));
  assert.equal(itemOf().merge_ready, undefined);
});

test('on a GitHub board, a call recorded while the tests run opens no PR and pushes nothing, and builder verified opens it', async (t) => {
  onHome(t);
  const ghDir = path.join(home, 'gh');
  const origin = remoteBoard(() => ({ github: 'owner/project' }));
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const { verify } = await built(env);
  const opened = () => fs.existsSync(ghDir) && calls(ghDir).some((a) => a[0] === 'pr' && a[1] === 'create');
  await handedBack(await finishWith(passing(calling('Kept the old name')), { env }));
  assert.deepEqual([git(origin, 'branch', '--list', 'me/orch/a1'), opened()], ['', false]);

  const verified = await verify();
  assert.equal(verified.code, 0, verified.err);
  assert.deepEqual([opened(), itemOf().lane], [true, 'review']);
});
