import { test } from 'node:test';
import assert from 'node:assert/strict';
import { git, commit, failingOnMain, finishWith, scratchRepo, onOrch, record, itemOf, threadOf, at, read, write, onHome, site } from './board-fixture.mjs';
import { landable } from './store.mjs';
import { builtCards } from './snapshot.mjs';
import { hubLineOf } from './hub-lines.mjs';

// docs/adr/2026-11-17-0519-a-land-failing-on-mains-own-test-blocks-on-mains-fix.md
// What a finish does with the task and main's fix when scan.test.mjs fails in its land and on main too, scripted as the
// same failure or another. suite-run.test.mjs holds how a run's failures are told apart from main's.
const SCAN = ['scan.test.mjs'];
// Card id, made when the wave has none, with its build started on repo and one commit on its branch.
async function built(repo, id = 'A1') {
  const wave = read(at('waves', 'w', 'wave.json'));
  if (!wave.items.some((i) => i.id === id)) wave.items.push({ id, title: `feat: ${id}`, phase: 'ready' });
  write(at('waves', 'w', 'wave.json'), wave);
  assert.equal((await onOrch('builder', 'start', `w/${id}`, '--worktree', '--repo', repo)).code, 0);
  commit(at('kickflip', 'worktrees', 'orch', id), `${id}.txt`, 'built\n', `feat: ${id}\n\nRefs: ${id}`);
}
const asksFiled = () => read(at('waves', 'w', 'wave.json')).items.filter((i) => i.from_ask);
const stillFails = (id) => threadOf(id).filter((m) => m.line === 'main-still-fails');

test("a land whose test fails on main too, but differently, files main's fix and blocks on it, keeping the build verified for its lander, whatever an open card's title names", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  const wave = read(at('waves', 'w', 'wave.json'));
  wave.items.find((i) => i.id === 'ENG-1').title = 'fix: scan.test lists nothing bad on main again';
  write(at('waves', 'w', 'wave.json'), wave);
  await built(repo);
  const main = git(repo, 'rev-parse', 'main');
  const r = await finishWith(failingOnMain(SCAN, { same: false }));
  assert.equal(r.code, 0, r.err);
  assert.equal(git(repo, 'rev-parse', 'main'), main, 'nothing landed');
  assert.equal(asksFiled().length, 1, "one ask for main's fix: no title is read");
  const [fix] = asksFiled();
  assert.match(fix.title, /scan\.test\.mjs/);
  assert.deepEqual(itemOf().deps, [fix.id]);
  assert.deepEqual([itemOf().land.state, itemOf().land.fix], ['verified', [`w/${fix.id}`]], 'its land names the fix it waits on');
  assert.deepEqual(itemOf().land.times.map((t) => t.end), ['base-fails']);
  assert.deepEqual(read(site('orch', 'data', 'main-fixes.json')), { [fix.from_ask]: { base: 'main', files: SCAN } });
  assert.match(r.out, new RegExp(`blocked by .*${fix.id}|blocked by #`));
  assert.ok(threadOf().some((m) => m.line === 'land-held-on-base'), 'the thread says why it waits');
  assert.ok(record().handed_back && record().finished?.at, 'handed back, still ready to land');
  assert.equal(record().calls?.length ?? 0, 0, 'no call to verify again');
  // What blocks it is the built card's, which its land's hold reads (domain.mjs landSkipOf).
  assert.deepEqual((await landable(site('orch'))).map((l) => [l.key, l.skip?.step]), [['w/A1', undefined]]);
  assert.equal((await builtCards(site('orch'))).get('w/A1').land.hold.step, 'blocked');
});

// docs/adr/2026-12-10-0100-a-land-excused-by-mains-own-failing-tests-files-mains-fix.md
// Card id's land, excused by main's own failure, goes on.
async function excused(repo, id) {
  await built(repo, id);
  const main = git(repo, 'rev-parse', 'main');
  const r = await finishWith(failingOnMain(SCAN), { id });
  assert.equal(r.code, 0, r.err);
  assert.equal(itemOf(id).lane, 'done', `${id} landed`);
  assert.notEqual(git(repo, 'rev-parse', 'main'), main, `${id} is on main`);
  assert.deepEqual(itemOf(id).deps ?? [], [], 'the fix blocks nothing');
}

// [A land files main's fix once per failure](../docs/adr/2026-12-10-2350-a-land-files-mains-fix-once-per-failure.md)
test("lands excused by the same failing test go on and file one ask, retitled at triage, and one line on it", async () => {
  const repo = scratchRepo();
  await excused(repo, 'A1');
  assert.equal(asksFiled().length, 1, "one ask for main's fix");
  const fix = asksFiled()[0];
  assert.match(fix.title, /scan\.test\.mjs/);
  const triaged = await onOrch('item', 'triage', `w/${fix.id}`, '--title', 'fix: the list holds nothing bad again', '--phase', 'discussing', '--summary', 'Main lists a bad name.');
  assert.equal(triaged.code, 0, triaged.err);
  await excused(repo, 'A2');
  await excused(repo, 'A3');
  assert.equal(asksFiled().length, 1, 'no second ask, though its title no longer names the test');
  assert.equal(stillFails(fix.id).length, 1, 'one line on it, naming the files once');
  assert.match(stillFails(fix.id)[0].inputs.files, /scan\.test\.mjs$/);
  assert.deepEqual(hubLineOf(stillFails(fix.id)[0]), { mark: 'Filed', fault: false, tone: 'blue' }, 'info on the fix, never a fault');
});

test("a land follows main's fix ask into the task it was folded into, and files afresh once that task closes", async () => {
  const repo = scratchRepo();
  await excused(repo, 'A1');
  const fix = asksFiled()[0];
  const folded = await onOrch('item', 'triage', `w/${fix.id}`, '--fold-into', 'w/ENG-1');
  assert.equal(folded.code, 0, folded.err);
  await excused(repo, 'A2');
  assert.equal(asksFiled().filter((i) => i.id !== fix.id).length, 0, 'nothing filed while the task it went into is open');
  assert.equal(stillFails('ENG-1').length, 1, 'the line goes on the task it went into');

  const wave = read(at('waves', 'w', 'wave.json'));
  Object.assign(wave.items.find((i) => i.id === 'ENG-1'), { lane: 'done', closed_at: new Date().toISOString() });
  write(at('waves', 'w', 'wave.json'), wave);
  await excused(repo, 'A3');
  await excused(repo, 'A4');
  assert.equal(asksFiled().filter((i) => i.id !== fix.id).length, 1, 'the failure after it closed files once');
});
