// [A card holds one land state](../docs/adr/2026-12-18-1230-a-card-holds-one-land-state.md)
// The land each step of a real build leaves on its card: the board's commands, run on a scratch repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { builtCards } from './snapshot.mjs';
import { closeStoppedLands } from './stopped-lands.mjs';
import { landTo, landTries, settleLand } from './land-moves.mjs';
import { LAND_STATES } from './land-state.mjs';
import { landable, takeRerun } from './store.mjs';
import { at, boardWorktree as worktree, commit, git, heldBoard, home, itemOf, launched, lines, onHome, onOrch, read, record, scratchRepo, site, tapMerge, threadOf, write } from './board-fixture.mjs';

const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
// The card's land less its time, its own times and its test tries, which tries() reads, each less its start and end.
const tries = () => itemOf().land.tries.map(({ at: ran, ended, ...rest }) => { assert.ok(Date.parse(ran)); assert.equal(ended >= ran, Boolean(rest.result)); return rest; });
// How each land the card had ended, oldest first, with how many waits it kept.
const ends = () => [...itemOf().past_lands ?? [], itemOf().land ?? {}].flatMap((l) => l.times ?? []).map((t) => {
  assert.ok(t.ended >= t.asked);
  for (const w of t.waits ?? []) assert.ok(w.from >= t.asked && w.to >= w.from);
  return [t.end, t.waits?.length ?? 0];
});
const land = () => {
  if (!itemOf().land) return null;
  const { since, tries: _, times: __, ...rest } = itemOf().land;
  assert.ok(Date.parse(since));
  return rest;
};
const ok = async (...args) => {
  const r = await onOrch(...args);
  assert.equal(r.code, 0, r.err);
  return r.out;
};
const setCard = (fields) => {
  const wave = read(at('waves', 'w', 'wave.json'));
  Object.assign(wave.items.find((i) => i.id === 'A1'), fields);
  write(at('waves', 'w', 'wave.json'), wave);
};
const toLand = async () => (await landable(site('orch'))).map((c) => c.key);

// A build handed back with a judgment call, one commit on its branch changing file, its session one the board launched.
async function handedBack(repo, file = 'shared/notes.md') {
  await ok('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  commit(worktree(), file, 'branch\n', 'feat: work\n\nRefs: A1');
  await ok('builder', 'call', 'w/A1', 'Kept the old name');
  await ok('builder', 'done', 'w/A1', '--summary', 'Built it.');
  write(recordFile(), { ...record(), session: { id: 's9', pid: null, log: 's9.log' } });
  setCard({ lane: 'progress' });
}
// The same build verified, its land refused by a change to the same file on main, and its resumed builder running.
async function fixing(repo) {
  await handedBack(repo);
  commit(repo, 'shared/notes.md', 'main\n');
  assert.equal((await onOrch('builder', 'verified', 'w/A1')).code, 1);
}

test("a hand-back writes no land, and builder verified's own land ends landed with its commit", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  await handedBack(repo);
  assert.equal(land(), null);
  await ok('builder', 'verified', 'w/A1');
  assert.deepEqual(land(), { state: 'landed', sha: git(repo, 'rev-parse', 'main') });
});

test('a land names its process while it runs', async (t) => {
  onHome(t);
  const repo = scratchRepo();
  const wave = JSON.stringify(at('waves', 'w', 'wave.json'));
  await ok('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  write(path.join(worktree(), 'seen.test.mjs'), `import test from 'node:test';\nimport fs from 'node:fs';\ntest('seen', () => { fs.writeFileSync(${JSON.stringify(path.join(home, 'seen.json'))}, fs.readFileSync(${wave})); });\n`);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  await ok('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  const during = read(path.join(home, 'seen.json')).items.find((i) => i.id === 'A1').land;
  assert.deepEqual([during.state, during.run], ['landing', { pid: process.pid }]);
  assert.equal(land().state, 'landed');
});

test("a hand-back's own test run writes no land, and is kept as a step of its own", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  const wave = JSON.stringify(at('waves', 'w', 'wave.json'));
  await ok('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  write(path.join(worktree(), 'seen.test.mjs'), `import test from 'node:test';\nimport fs from 'node:fs';\ntest('seen', () => { fs.writeFileSync(${JSON.stringify(path.join(home, 'seen.json'))}, fs.readFileSync(${wave})); });\n`);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  await ok('builder', 'call', 'w/A1', 'Kept the old name');
  await ok('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  const during = read(path.join(home, 'seen.json')).items.find((i) => i.id === 'A1');
  assert.equal(during.land, undefined);
  assert.equal(land(), null);
  const [run, ...others] = itemOf().hand_back_tests;
  assert.deepEqual([others, during.hand_back_tests], [[], [{ asked: run.asked, at: run.at }]]);
  assert.ok(run.at >= run.asked && run.ended >= run.at);
  assert.equal(run.result, 'passed');
  assert.deepEqual(ends(), []);
});

test("builder verified while a question holds the card leaves its land verified, and a new build's start drops it", async (t) => {
  onHome(t);
  await handedBack(scratchRepo());
  write(site('orch', 'data', 'owner.json'), { topics: [], items: [{ id: 'q1', kind: 'question', topic: 'item:w/A1', question: 'Which?', options: ['A', 'B'], state: 'open', asked: new Date().toISOString() }] });
  await ok('builder', 'verified', 'w/A1');
  assert.deepEqual(land(), { state: 'verified' });
  assert.equal((await builtCards(site('orch'))).get('w/A1').land.state, 'verified');
  launched('orch', 'w/A1');
  await ok('builder', 'start', 'w/A1', '--kind', 'build');
  assert.equal(land(), null);
});

test('a refused land is being fixed by the builder the board resumes, with what the land hit', async (t) => {
  onHome(t);
  await fixing(scratchRepo());
  assert.deepEqual(land(), { state: 'fixing', from: 'land', reason: `rebasing me/orch/a1 onto main conflicts in shared/notes.md; resolve it in ${worktree()} and land again` });
  assert.deepEqual(ends(), [['conflicts', 1]]);
});

// docs/adr/2026-12-10-0530-a-verified-build-left-in-landing-lands-again.md
test('A resumed builder that stops with a Next, then a block that ends, still lands', async (t) => {
  onHome(t);
  const repo = scratchRepo();
  await fixing(repo);
  assert.ok(await takeRerun(site('orch'), 'w/A1'));
  assert.equal(land().state, 'fixing');
  await ok('builder', 'progress', 'w/A1', '--phase', 'building', 'resolving the conflict');
  assert.notEqual(spawnRebase(repo), 0, 'the rebase stops on the conflict');
  write(path.join(worktree(), 'shared', 'notes.md'), 'main\nbranch\n');
  git(worktree(), 'add', '-A');
  git(worktree(), '-c', 'core.editor=true', 'rebase', '--continue');
  setCard({ blocked_until: 'main is fixed' });
  await ok('builder', 'done', 'w/A1', '--next', 'Land it once main is fixed');
  assert.deepEqual(land(), { state: 'verified' });
  assert.equal((await builtCards(site('orch'))).get('w/A1').land.hold.step, 'blocked');

  setCard({ blocked_until: undefined, next: undefined });
  assert.deepEqual(await toLand(), ['w/A1'], 'its last status line says building, its land says it waits');
  assert.equal((await builtCards(site('orch'))).get('w/A1').land.hold, null);
  launched('orch', 'w/A1', 'lander');
  await ok('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Lander', '--phase', 'landing', '--progress', 'taking up the verified build');
  await ok('builder', 'done', 'w/A1', '--text', 'Landed it.');
  assert.deepEqual(land(), { state: 'landed', sha: git(repo, 'rev-parse', 'main') });
});
// The exit code of rebasing the worktree's branch on repo's main.
function spawnRebase(repo) {
  try { git(worktree(), 'rebase', git(repo, 'rev-parse', 'main')); return 0; } catch { return 1; }
}

test("the orchestrator's own words for a stopped land are new work: its builder's stop leaves no land to launch", async (t) => {
  onHome(t);
  await handedBack(scratchRepo());
  write(recordFile(), { ...record(), verified: { at: new Date().toISOString() } });
  await settleLand(site('orch'), 'w/A1');
  assert.deepEqual(land(), { state: 'verified' });
  await ok('builder', 'resume', 'w/A1', '--text', 'Rename the button');
  assert.deepEqual([land().state, land().from], ['fixing', 'orchestrator']);
  assert.ok(await takeRerun(site('orch'), 'w/A1'));
  await ok('builder', 'done', 'w/A1', '--next', 'Pick a name');
  assert.equal(land(), null);
  assert.deepEqual(await toLand(), []);
});

test("a land with nothing to land ends landed with no commit, and one held for the owner's Merge waits verified", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  await ok('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  await ok('builder', 'call', 'w/A1', 'Measured it; nothing to change');
  await ok('builder', 'done', 'w/A1', '--summary', 'Wrote the report.');
  await ok('builder', 'verified', 'w/A1');
  assert.deepEqual(land(), { state: 'landed' });

  heldBoard();
  launched('orch', 'w/A1');
  await ok('builder', 'start', 'w/A1', '--kind', 'build');
  assert.equal(land(), null);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  await ok('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.deepEqual(land(), { state: 'verified' });
  tapMerge();
  await ok('land', 'w/A1', '--text', 'Checked it.');
  assert.deepEqual(land(), { state: 'landed', sha: git(repo, 'rev-parse', 'main') });
  assert.deepEqual(ends(), [['nothing', 0], ['held', 1], ['landed', 0]], 'every land is kept, and one with nothing to test waits for no turn');
});

test('a landing whose process is gone settles on the next pass, with no line of its own', async (t) => {
  onHome(t);
  await handedBack(scratchRepo());
  write(recordFile(), { ...record(), verified: { at: new Date().toISOString() } });
  await landTo(site('orch'), 'w/A1', 'landing', { run: { pid: 2 ** 22 + 12345 } });
  const said = () => lines(site('orch', 'data', 'events.jsonl')).length + (fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')) ? threadOf().length : 0);
  const before = said();
  const pass = async () => closeStoppedLands(site('orch'), [...(await builtCards(site('orch'))).values()], { log() {}, stale() {} });
  assert.equal(await pass(), 0);
  assert.deepEqual(land(), { state: 'verified' });
  assert.deepEqual(ends(), [['stopped', 0]]);
  assert.equal(said(), before);
  await landTo(site('orch'), 'w/A1', 'landing', { run: { pid: process.pid } });
  await pass();
  assert.equal(land().state, 'landing', 'one whose process lives is left alone');
});

// [A land keeps each of its test tries](../docs/adr/2026-12-20-1910-a-land-keeps-each-of-its-test-tries.md)
test('a land whose main moves while it tests keeps both tries on the landed card, and says the second while it runs', async (t) => {
  onHome(t);
  const repo = scratchRepo();
  const wave = JSON.stringify(at('waves', 'w', 'wave.json'));
  const seen = (n) => path.join(home, `seen-${n}.json`);
  await ok('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  // Each run of this test keeps the card as it reads then; the first also moves main.
  write(path.join(worktree(), 'seen.test.mjs'), `import test from 'node:test';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
test('seen', () => {
  const first = !fs.existsSync(${JSON.stringify(seen(1))});
  fs.copyFileSync(${wave}, first ? ${JSON.stringify(seen(1))} : ${JSON.stringify(seen(2))});
  if (first) execFileSync('git', ['-C', ${JSON.stringify(repo)}, 'commit', '--quiet', '--allow-empty', '-m', 'moved']);
});
`);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  await ok('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  const during = (n) => read(seen(n)).items.find((i) => i.id === 'A1').land;
  assert.deepEqual(during(1).tries.map((r) => [r.why, r.result]), [['first', undefined]]);
  assert.equal(LAND_STATES.landing.card(during(2)), 'Landing: testing (try 2), main moved');
  assert.equal(land().state, 'landed');
  assert.deepEqual(tries(), [{ why: 'first', result: 'passed' }, { why: 'base-moved', base: 'main', result: 'passed' }]);
  assert.deepEqual(ends(), [['landed', 2]], 'one land, which waited before each of its runs');
});

// [A land and its retests are resume points of the build's run](../docs/adr/2026-12-22-0510-a-land-and-its-retests-are-resume-points-of-the-builds-run.md)
const points = () => threadOf().filter((m) => m.resume).map(({ run, phase, resume }) => { assert.deepEqual([run, phase], [record().started, 'landing']); return resume; });

test("a land's start, and its retest once main moved, are stored as resume points of the build's run, the retest naming the task that landed", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  await ok('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  // The first run of this test moves main by a commit another card, still landing, has put there.
  const ran = path.join(home, 'ran');
  write(path.join(worktree(), 'moves.test.mjs'), `import test from 'node:test';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
test('moves', () => {
  if (fs.existsSync(${JSON.stringify(ran)})) return;
  fs.writeFileSync(${JSON.stringify(ran)}, '');
  const git = (...args) => execFileSync('git', ['-C', ${JSON.stringify(repo)}, ...args], { encoding: 'utf8' }).trim();
  git('commit', '--quiet', '--allow-empty', '-m', 'moved');
  const file = ${JSON.stringify(at('waves', 'w', 'wave.json'))};
  const wave = JSON.parse(fs.readFileSync(file, 'utf8'));
  wave.items.push({ id: 'Z9', title: 'feat: other', lane: 'progress', land: { state: 'landing', since: '2026-12-20T00:00:00.000Z', sha: git('rev-parse', 'HEAD') } });
  fs.writeFileSync(file, JSON.stringify(wave));
});
`);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  await ok('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.deepEqual(points(), [{ from: 'landing', notes_from: null }, { from: 'retest', notes_from: null, why: 'base-moved', base: 'main', landed: ['w/Z9'] }]);
  assert.equal(threadOf().filter((m) => m.resume).at(-1).text, 'Landing: testing again, main moved (w/Z9 landed)');
});

test('each land of a card writes its own start, the land after a failed one included', async (t) => {
  onHome(t);
  const repo = scratchRepo();
  await ok('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  const testing = (body) => commit(worktree(), 'work.test.mjs', `import test from 'node:test';\ntest('work', () => {${body}});\n`, 'feat: work\n\nRefs: A1');
  testing(" throw new Error('boom'); ");
  write(recordFile(), { ...record(), session: { id: 's9', pid: null, log: 's9.log' } });
  setCard({ lane: 'progress' });
  assert.equal((await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.')).code, 1);
  assert.ok(await takeRerun(site('orch'), 'w/A1'));
  testing('');
  await ok('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.deepEqual(points().map((r) => r.from), ['landing', 'landing']);
});

test("a land's commit is on its card once it is on main, before the card closes", async (t) => {
  onHome(t);
  await handedBack(scratchRepo());
  await landTo(site('orch'), 'w/A1', 'landing', { run: { pid: process.pid } });
  await landTries(site('orch'), 'w/A1').landed('f00');
  assert.deepEqual(land(), { state: 'landing', run: { pid: process.pid }, sha: 'f00' });
});

test('a land refused by its tests keeps the failed try, and the land after the fix says why it tests again', async (t) => {
  onHome(t);
  const repo = scratchRepo();
  await ok('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  const testing = (body) => commit(worktree(), 'work.test.mjs', `import test from 'node:test';\ntest('work', () => {${body}});\n`, 'feat: work\n\nRefs: A1');
  testing(" throw new Error('boom'); ");
  write(recordFile(), { ...record(), session: { id: 's9', pid: null, log: 's9.log' } });
  setCard({ lane: 'progress' });
  assert.equal((await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.')).code, 1);
  assert.equal(land().state, 'fixing');
  assert.deepEqual(tries(), [{ why: 'first', result: 'failed' }]);
  assert.ok(await takeRerun(site('orch'), 'w/A1'));
  testing('');
  await ok('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.deepEqual(tries(), [{ why: 'first', result: 'failed' }, { why: 'tests-failed', result: 'passed' }]);
  assert.deepEqual(ends(), [['tests-failed', 1], ['landed', 1]]);
});

test('a card in Done takes no new land', async (t) => {
  onHome(t);
  setCard({ lane: 'done', closed_at: new Date().toISOString() });
  await landTo(site('orch'), 'w/A1', 'failed', { reason: 'late' });
  await settleLand(site('orch'), 'w/A1');
  assert.equal(land(), null);
});
