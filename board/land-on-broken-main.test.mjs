import { test } from 'node:test';
import assert from 'node:assert/strict';
import { git, commit, scratchRepo, boardWorktree as worktree, onOrch, record, itemOf, threadOf, at, read, write, onHome, site } from './board-fixture.mjs';
import { landable } from './store.mjs';
import { builtCards } from './snapshot.mjs';
import { hubLineOf } from './hub-lines.mjs';

// docs/adr/2026-11-17-0519-a-land-failing-on-mains-own-test-blocks-on-mains-fix.md
// Main fails scan.test.mjs, which reads shared/list.mjs: a change to that file touches the test.
const SCAN = "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { bad } from './shared/list.mjs';\ntest('scan', () => { assert.deepEqual(bad, [], 'list nothing bad'); });\n";
function brokenMain() {
  const repo = scratchRepo();
  write(`${repo}/shared/list.mjs`, "export const bad = ['old'];\n");
  commit(repo, 'scan.test.mjs', SCAN, 'test: scan');
  return repo;
}
async function built(repo, list) {
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(worktree(), 'shared/list.mjs', list, 'feat: work\n\nRefs: A1');
}

test("a land whose test fails on main too, but differently, files main's fix and blocks on it, keeping the build verified for its lander", async (t) => {
  onHome(t);
  const repo = brokenMain();
  await built(repo, "export const bad = ['old', 'new'];\n");
  const main = git(repo, 'rev-parse', 'main');
  const r = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(r.code, 0, r.err);
  assert.equal(git(repo, 'rev-parse', 'main'), main, 'nothing landed');
  const items = read(at('waves', 'w', 'wave.json')).items;
  const fix = items.find((i) => !['A1', 'ENG-1'].includes(i.id));
  assert.ok(fix, 'a card for main\'s fix was filed');
  assert.match(fix.title, /scan\.test\.mjs/);
  assert.deepEqual(itemOf().deps, [fix.id]);
  assert.deepEqual([itemOf().land.state, itemOf().land.fix], ['verified', [`w/${fix.id}`]], 'its land names the fix it waits on');
  assert.deepEqual(itemOf().land.times.map((t) => t.end), ['base-fails']);
  assert.deepEqual(read(site('orch', 'data', 'main-fixes.json')), { [fix.from_ask]: { base: 'main', files: ['scan.test.mjs'] } });
  assert.match(r.out, new RegExp(`blocked by .*${fix.id}|blocked by #`));
  assert.ok(threadOf().some((m) => m.line === 'land-held-on-base'), 'the thread says why it waits');
  assert.ok(record().handed_back && record().finished?.at, 'handed back, still ready to land');
  assert.equal(record().calls?.length ?? 0, 0, 'no call to verify again');
  // What blocks it is the built card's, which its land's hold reads (domain.mjs landSkipOf).
  assert.deepEqual((await landable(site('orch'))).map((l) => [l.key, l.skip?.step]), [['w/A1', undefined]]);
  assert.equal((await builtCards(site('orch'))).get('w/A1').land.hold.step, 'blocked');
});

test("a land whose test fails on main too files main's fix though an open card's title names the test: no title is read", async () => {
  const repo = brokenMain();
  const wave = read(at('waves', 'w', 'wave.json'));
  wave.items.find((i) => i.id === 'ENG-1').title = 'fix: scan.test lists nothing bad on main again';
  write(at('waves', 'w', 'wave.json'), wave);
  await built(repo, "export const bad = ['old', 'new'];\n");
  const r = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(r.code, 0, r.err);
  assert.equal(asksFiled().length, 1, "one ask for main's fix");
  assert.deepEqual(itemOf().deps, [asksFiled()[0].id]);
});

// docs/adr/2026-12-10-0100-a-land-excused-by-mains-own-failing-tests-files-mains-fix.md
test("a land excused by main's own failing test lands and files main's fix once, after its build was verified", async () => {
  const repo = brokenMain();
  const same = "// The bad names.\nexport const bad = ['old'];\n";
  await built(repo, same);
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Kept the list')).code, 0);
  assert.match((await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.')).out, /^handed back: /m);
  const main = git(repo, 'rev-parse', 'main');
  const r = await onOrch('builder', 'verified', 'w/A1', '--note', 'Checked.');
  assert.equal(r.code, 0, r.err);
  assert.notEqual(git(repo, 'rev-parse', 'main'), main, 'it landed');
  assert.equal(itemOf().lane, 'done');
  const fixes = () => read(at('waves', 'w', 'wave.json')).items.filter((i) => !['A1', 'A2', 'ENG-1'].includes(i.id));
  assert.equal(fixes().length, 1, 'one ask for main\'s fix');
  assert.match(fixes()[0].title, /scan\.test\.mjs/);
  assert.deepEqual(itemOf().deps ?? [], [], 'it blocks nothing');

  // A second land excused by the same failure finds that ask open and files none.
  const wave = read(at('waves', 'w', 'wave.json'));
  wave.items.push({ id: 'A2', title: 'feat: two', phase: 'ready' });
  write(at('waves', 'w', 'wave.json'), wave);
  assert.equal((await onOrch('builder', 'start', 'w/A2', '--worktree', '--repo', repo)).code, 0);
  commit(at('kickflip', 'worktrees', 'orch', 'A2'), 'shared/list.mjs', "// The bad names, again.\nexport const bad = ['old'];\n", 'feat: two\n\nRefs: A2');
  const second = await onOrch('builder', 'done', 'w/A2', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(second.code, 0, second.err);
  assert.equal(itemOf('A2').lane, 'done');
  assert.equal(fixes().length, 1, 'no second ask');
});

// [A land files main's fix once per failure](../docs/adr/2026-12-10-2350-a-land-files-mains-fix-once-per-failure.md)
// Card id is built with a change that leaves main's failure as it is, and its land, excused by it, goes on.
async function excused(repo, id) {
  const wave = read(at('waves', 'w', 'wave.json'));
  wave.items.push({ id, title: `feat: ${id}`, phase: 'ready' });
  write(at('waves', 'w', 'wave.json'), wave);
  assert.equal((await onOrch('builder', 'start', `w/${id}`, '--worktree', '--repo', repo)).code, 0);
  commit(at('kickflip', 'worktrees', 'orch', id), 'shared/list.mjs', `// The bad names, by ${id}.\nexport const bad = ['old'];\n`, `feat: ${id}\n\nRefs: ${id}`);
  const r = await onOrch('builder', 'done', `w/${id}`, '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(r.code, 0, r.err);
  assert.equal(itemOf(id).lane, 'done', `${id} landed`);
}
const asksFiled = () => read(at('waves', 'w', 'wave.json')).items.filter((i) => i.from_ask);
const stillFails = (id) => threadOf(id).filter((m) => m.line === 'main-still-fails');

test("lands excused by the same failing test file one ask, retitled at triage, and one line on it", async () => {
  const repo = brokenMain();
  await excused(repo, 'A1');
  assert.equal(asksFiled().length, 1, "one ask for main's fix");
  const fix = asksFiled()[0];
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
  const repo = brokenMain();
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
