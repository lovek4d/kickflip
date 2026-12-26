// [Each repo's test time limit adjusts itself](../docs/adr/2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { tempDir } from '../shared/temp-dir.mjs';

const home = fs.realpathSync(tempDir('repo-facts-'));
process.env.HOME = home;
const { repoFacts } = await import('./repo-facts.mjs');
const { answerRun, endRun, markPast, startLimit } = await import('../board/test-limits.mjs');
const { suiteStateFile } = await import('./boards.mjs');

const SERVER = new URL('../board/server.mjs', import.meta.url).pathname;
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
// A board on github's repo holding items, its folder in home, with its data files.
function board(name, github, { items = [], branch = 'main', data = {} } = {}) {
  const dir = path.join(home, 'boards', name);
  write(path.join(dir, 'board.json'), { items: 'data/items.json', slug: name });
  write(path.join(dir, 'data', 'items.json'), { items });
  for (const [file, value] of Object.entries(data)) write(path.join(dir, 'data', file), value);
  return [name, { dir, port: 1, cmd: [process.execPath, SERVER], github, branch, local: true, owner: { repo: path.join(home, 'dev', 'app') } }];
}
const landed = (id, ended) => ({ id, title: 'x', lane: 'done', land: { state: 'landed', tries: [{ at: ended, result: 'failed' }, { at: ended, ended, result: 'passed' }] } });
const at = (day) => `2026-12-${day}T10:00:00.000Z`;

// The page's lines for facts, as text.
const context = vm.createContext({ location: { hostname: 'x', host: 'x' }, navigator: {}, setTimeout, clearTimeout });
const load = (file) => vm.runInContext(fs.readFileSync(new URL(`../board/public/${file}`, import.meta.url), 'utf8'), context);
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-links.js']) load(file);
context.BoardUI.time = (iso) => iso.slice(5, 10);
load('ui-repo-facts.js');
const html = (facts) => context.BoardUI.repoFacts(facts);
const lines = (facts) => html(facts).split('</p>').filter(Boolean).map((l) => l.replace(/<[^>]*>/g, ''));

test('a repo with one board and no runs yet says where it is and its starting limits, and nothing it has no record of', () => {
  fs.rmSync(suiteStateFile(), { force: true });
  const manifest = { sites: Object.fromEntries([board('solo', 'o/solo')]) };
  const facts = repoFacts('solo', manifest);
  assert.deepEqual([facts.folder, facts.boards, facts.main, facts.nightly], ['~/dev/app', ['solo'], undefined, undefined]);
  assert.deepEqual(lines(facts), ['Folder ~/dev/app', 'Merge test time limit 5 min · no passing run yet', 'Nightly test time limit 5 min · no passing run yet']);
});

// docs/adr/2026-12-25-0602-landing-shows-on-every-board-on-a-git-repo.md
test('a board says whether it works on a git repo: a clone, a folder in one, and not a plain folder', () => {
  const [, onGithub] = board('git', 'o/git');
  const [, onFolder] = board('folder', undefined);
  const git = (site) => repoFacts('b', { sites: { b: site } }).git;
  assert.equal(git(onGithub), true);
  assert.equal(git(onFolder), false);
  fs.mkdirSync(path.join(home, 'dev', 'repo', '.git'), { recursive: true });
  assert.equal(git({ ...onFolder, owner: { repo: path.join(home, 'dev', 'repo') } }), true);
  assert.equal(git({ ...onFolder, owner: { repo: path.join(home, 'dev', 'repo', 'sub') } }), true);
});

test('two boards on one repo read the same facts, name each other, and say they are the same', async () => {
  const manifest = { sites: Object.fromEntries([
    board('one', 'o/two', { items: [landed('A', at(10))] }), board('two', 'o/two', { items: [landed('B', at(12))] }), board('other', 'o/other'),
  ]) };
  for (const seconds of [60, 185]) await endRun({ repo: 'o/two', suite: 'land', seconds, files: {}, passed: true, whole: true, stopped: false });
  write(suiteStateFile(), { night: '2026-12-11', last: { at: at(11), runs: [{ route: 'one', ok: true }] } });
  const facts = repoFacts('two', manifest);
  assert.deepEqual(facts, repoFacts('one', manifest));
  assert.deepEqual(facts.main, { ok: true, at: at(12) }, "the other board's later land");
  assert.deepEqual(lines(facts), ['Folder ~/dev/app', 'Boards /one, /two', 'Merge test time limit 5 min · longest of the last 2 passing runs 3m 5s', 'Nightly test time limit 5 min · no passing run yet',
    'Last tests on main passed 12-12', 'Last nightly passed 12-11', 'The same on every board of this repo.']);
});

test("a red main reads failed until its fix is Done, linking the task, whatever landed since; another branch's failure is not its own", () => {
  fs.rmSync(suiteStateFile(), { force: true });
  const fix = (lane) => ({ id: 'F', title: 'x', lane, from_ask: 'e1', created: at(13) });
  const facts = (lane, base = 'main') => repoFacts('red', { sites: Object.fromEntries([board('red', 'o/red', { items: [fix(lane), landed('A', at(14))], data: { 'main-fixes.json': { e1: { base, files: ['a.test.mjs'] } } } })]) });
  const red = facts('todo');
  assert.deepEqual(red.main, { ok: false, at: at(13), href: '/red/#selectedCard=red%2FF' });
  assert.match(html(red), /<span class="bad"><a href="\/red\/#selectedCard=red%2FF">failed 12-13<\/a><\/span>/);
  assert.deepEqual(facts('done').main, { ok: true, at: at(14) });
  assert.deepEqual(facts('todo', 'next').main, { ok: true, at: at(14) });
});

test('a fix folded into a task links that task, with no time, as the task is older than the failure', () => {
  const manifest = { sites: Object.fromEntries([board('fold', 'o/fold', { items: [{ id: 'G', title: 'x', lane: 'progress', created: at(1) }], data: { 'main-fixes.json': { e9: { base: 'main', files: ['a.test.mjs'] } }, 'ask-links.json': { links: { e9: 'fold/G' } } } })]) };
  assert.deepEqual(repoFacts('fold', manifest).main, { ok: false, href: '/fold/#selectedCard=fold%2FG' });
});

test('a nightly that failed links the task it filed and is main\'s last run; one that couldn\'t run says why, and says nothing of main', () => {
  const manifest = { sites: Object.fromEntries([board('night', 'o/night', { items: [landed('A', at(10))] })]) };
  const run = (r) => { write(suiteStateFile(), { last: { at: at(15), runs: [{ route: 'night', ...r }] } }); return repoFacts('night', manifest); };
  const failed = run({ ok: false, href: '/night/#selectedCard=ask%3Ae2' });
  assert.deepEqual([failed.main.ok, failed.main.at, failed.nightly.href], [false, at(15), '/night/#selectedCard=ask%3Ae2']);
  const broken = run({ ok: false, error: 'it has no repo folder' });
  assert.deepEqual(broken.main, { ok: true, at: at(10) });
  assert.equal(lines(broken).at(-1), 'Last nightly couldn’t run 12-15: it has no repo folder');
});

test('a changed limit says when and why', async () => {
  const facts = (changed) => ({ folder: '/r', boards: ['a'], branch: 'main', limits: { land: { minutes: 9, runs: 10, longest: '7m 0s', changed }, nightly: { minutes: 5, runs: 1, longest: '45s' } } });
  const land = (changed) => lines(facts({ at: at(16), ...changed }))[1];
  assert.equal(land({ from: 5, why: 'raised', length: '7m 0s', reason: 'more <tests>' }), 'Merge test time limit 9 min · longest of the last 10 passing runs 7m 0s · up from 5 min at 12-16, a 7m 0s run being normal: more &lt;tests&gt;');
  assert.equal(land({ from: 20, why: 'lowered', length: '7m 0s' }), 'Merge test time limit 9 min · longest of the last 10 passing runs 7m 0s · down from 20 min at 12-16, no run being near it');
  assert.equal(land({ from: 5, why: 'moved' }), 'Merge test time limit 9 min · longest of the last 10 passing runs 7m 0s · from a board’s old setting at 12-16');
  assert.equal(lines(facts())[2], 'Nightly test time limit 5 min · the last passing run took 45s');
  await startLimit('o/moved', 'land', 20);
  assert.equal(repoFacts('moved', { sites: Object.fromEntries([board('moved', 'o/moved')]) }).limits.land.changed.why, 'moved');
});

test("a raised limit's reason links the tasks it names, live or archived, on the board it was given on, though another board of the repo reads it", async () => {
  const task = (id, lane) => ({ id, title: 'x', lane });
  const manifest = { sites: Object.fromEntries([
    board('asked', 'o/names', { items: [task('T-1', 'todo')], data: { 'done-archive.json': { cards: [{ key: 'asked/T-2', file: 'asked', item: task('T-2', 'done') }] } } }),
    board('reads', 'o/names', { items: [task('T-1', 'done')] }),
  ]) };
  const raise = async (suite, key, reason) => {
    const id = await markPast({ repo: 'o/names', suite, site: manifest.sites.asked.dir, key, name: 'x', minutes: 5, running: [], last: [], grew: [], tail: '' });
    await answerRun(manifest.sites.asked.dir, id, 'normal', reason);
    await endRun({ repo: 'o/names', suite, id, seconds: 600, files: {}, passed: true, whole: true, stopped: false });
  };
  await raise('land', 'asked/T-9', 'filed T-1 & T-2, not T-3');
  await raise('nightly', null, 'see T-1');
  const drawn = html(repoFacts('reads', manifest));
  assert.match(drawn, /normal: filed <a href="\/asked\/#selectedCard=asked%2FT-1">T-1<span class="status link-lane todo"><\/span><\/a> &amp; <a href="\/asked\/#selectedCard=asked%2FT-2">T-2<span class="status link-lane done"><\/span><\/a>, not T-3</);
  assert.match(drawn, /normal: see <a href="\/asked\/#selectedCard=asked%2FT-1">T-1</);
});

test('an answer saved before it carried facts draws none', () => assert.equal(html(undefined), ''));
