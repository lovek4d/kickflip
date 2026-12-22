// [A resumed run opens a new row when other lines came between](../docs/adr/2026-12-16-2330-a-resumed-run-opens-a-new-row-when-other-lines-came-between.md)
// A run resumed on its own record (a failed land, the orchestrator's builder resume, a cleared pause, a lander on the
// builder's session) keeps adding to its row while nothing else came after the row's last line; once any other line
// came between, it opens a new row, "<agent> · resumed · <why>", the why read from the resume's stored field, and the
// row's notes link opens the run's one notes file at the part written since the resume.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { threadOf } from './domain.mjs';
import { fixedDate } from '../shared/fixed-clock.mjs';
import { at as homeAt, site, write, read, onHome, threadOf as threadFileOf } from './board-fixture.mjs';
import * as store from './store.mjs';
import { rerunBrief, resumeBrief } from './headless.mjs';

const at = (minute) => `2026-12-16T02:${String(minute).padStart(2, '0')}:00.000Z`;
const NOW = Date.parse(at(30));
const context = vm.createContext({ Date: fixedDate(() => NOW), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const textOf = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const rows = (html) => [...html.matchAll(/<div class="msg status-line run-row[^"]*">.*?<\/div>/g)].map((m) => m[0]);
const plain = (value) => JSON.parse(JSON.stringify(value));

// A build that started at 4, worked, and was resumed at 12 after a failed land; its record is open again.
const build = { main: { kind: 'claude', model: 'opus', started: at(4), notes: 'w__A1-1.md' } };
const status = (minute, text) => ({ ts: at(minute), who: 'claude', kind: 'status', phase: 'building', text });
const rerun = (minute, resume, text = 'Resumed: Its land failed: 2 tests') => ({ ts: at(minute), who: 'claude', kind: 'hub', line: 'builder-rerun', run: at(4), resume, text });
const worked = [status(5, 'Writing the test'), status(9, 'Handed back')];

test('a resume with nothing between keeps adding to its own row', () => {
  const html = ui.threadMessages(threadOf('w/A1', { agents: build, lines: [...worked, rerun(12, { from: 'land', notes_from: 4 }), status(14, 'Fixing the fold')] }));
  assert.equal(rows(html).length, 1);
  assert.match(textOf(rows(html)[0]), /^Claude Opus agent · running \(26m\) · notes · /);
  assert.equal(ui.runsOf(threadOf('w/A1', { agents: build, lines: [...worked, rerun(12, { from: 'land' })] })).length, 1);
});

test("a resume after the owner's message opens a new row reading resumed and why, and the earlier row stays finished", () => {
  const said = { ts: at(10), who: 'love', text: 'Check the bursts too' };
  const msgs = threadOf('w/A1', { agents: build, lines: [...worked, said, rerun(12, { from: 'land', notes_from: 4 }), status(14, 'Fixing the fold')] });
  const html = ui.threadMessages(msgs);
  const [first, second] = rows(html);
  assert.equal(rows(html).length, 2);
  assert.match(textOf(first), /^Claude Opus agent · finished · notes · /);
  assert.match(textOf(second), /^Claude Opus agent · resumed · land failed · running \(18m\) · notes · /);
  assert.ok(html.indexOf(first) < html.indexOf('Check the bursts too') && html.indexOf('Check the bursts too') < html.indexOf(second), 'the new row draws below the message');
  assert.deepEqual(plain(ui.runsOf(msgs).map((r) => [r.run, r.section, r.state, r.lines.length])), [[at(4), null, 'finished', 3], [at(4), at(12), 'running', 2]]);
});

test("the orchestrator's message, another agent's line or a reply in between opens a new row too", () => {
  const between = [
    { ts: at(10), who: 'claude', text: 'Verified the calls.' },
    { ts: at(10), who: 'claude', kind: 'hub', line: 'reminder-set', text: 'Reminder set' },
  ];
  for (const line of between) {
    assert.equal(rows(ui.threadMessages(threadOf('w/A1', { agents: build, lines: [...worked, line, rerun(12, { from: 'land' })] }))).length, 2, line.text);
  }
  const replied = { id: 'm1', ts: at(3), kind: 'item-message', data: { key: 'w/A1', text: 'Start' }, reply: { md: 'On it.', at: at(10) } };
  assert.equal(ui.runsOf(threadOf('w/A1', { agents: build, lines: [...worked, rerun(12, { from: 'land' })], events: [replied] })).length, 2, 'a reply');
  const calls = { main: { ...build.main, calls: [{ at: at(8), text: 'Kept the name' }] } };
  assert.equal(ui.runsOf(threadOf('w/A1', { agents: calls, lines: [...worked, rerun(12, { from: 'land' })] })).length, 1, "the run's own calls are no other line");
});

test('the why comes from the stored field, never from the line words', () => {
  const said = { ts: at(10), who: 'love', text: 'Hm' };
  const why = (resume) => textOf(rows(ui.threadMessages(threadOf('w/A1', { agents: build, lines: [...worked, said, rerun(12, resume, 'Resumed: Its land failed: but the words say otherwise')] })))[1]);
  assert.match(why({ from: 'land' }), /· resumed · land failed ·/);
  assert.match(why({ from: 'orchestrator' }), /· resumed · sent back ·/);
  assert.match(why({ from: 'pr' }), /· resumed · PR rework ·/);
  assert.match(why({ from: 'held' }), /· resumed · unblocked ·/);
  assert.match(why({ from: 'usage' }), /· resumed · the usage pause lifted ·/);
});

test("a lander on the builder's run, after other lines, opens a resumed row to land", () => {
  const agents = { ...build, lander: { kind: 'claude', model: 'opus', label: 'Lander', started: at(12), done: at(15) } };
  agents.main = { ...build.main, done: at(9) };
  const verified = { ts: at(10), who: 'claude', text: 'Verified.' };
  const html = ui.threadMessages(threadOf('w/A1', { agents, lines: [...worked, verified] }));
  assert.deepEqual(rows(html).map((r) => textOf(r).split(' · notes')[0]), ['Claude Opus agent · finished', 'Claude Opus agent · resumed · to land · finished']);
  assert.equal(rows(ui.threadMessages(threadOf('w/A1', { agents, lines: worked }))).length, 1, 'right after its build');
});

// [A land and its retests are resume points of the build's run](../docs/adr/2026-12-22-0510-a-land-and-its-retests-are-resume-points-of-the-builds-run.md)
const landing = (minute, text, resume) => ({ ...status(minute, text), phase: 'landing', run: at(4), ...(resume ? { resume } : {}) });
const landStart = (minute) => landing(minute, 'Landing: rebasing onto main and landing', { from: 'landing', notes_from: null });
const retest = (minute, tried) => landing(minute, 'Landing: the words say otherwise', { from: 'retest', notes_from: null, ...tried });
const rowWords = (lines) => rows(ui.threadMessages(threadOf('w/A1', { agents: build, lines }))).map((r) => textOf(r).replace(/ (?:\(\d+m\) )?· notes.*/, ''));
const saidAt = (minute) => ({ ts: at(minute), who: 'love', text: 'Why so long?' });

test("a land after another entry opens a new row reading landing, and one right after its build's lines stays in the build's row", () => {
  assert.deepEqual(rowWords([...worked, saidAt(10), landStart(12), landing(13, 'Landing: 12 test files')]), ['Claude Opus agent · finished', 'Claude Opus agent · resumed · landing · running']);
  assert.deepEqual(rowWords([...worked, landStart(12), landing(13, 'Landing: 12 test files')]), ['Claude Opus agent · running']);
});

test('a retest after an owner message opens a new row naming why and the task that landed, and one with nothing between stays in its row', () => {
  const moved = { why: 'base-moved', base: 'main', landed: ['w/A2'] };
  const before = [...worked, landStart(10), landing(11, 'Landing: 12 test files')];
  assert.deepEqual(rowWords([...before, saidAt(12), retest(13, moved)]), ['Claude Opus agent · finished', 'Claude Opus agent · resumed · testing again, main moved (w/A2 landed) · running']);
  assert.deepEqual(rowWords([...before, retest(13, moved)]), ['Claude Opus agent · running']);
  const why = (tried) => rowWords([...before, saidAt(12), retest(13, tried)])[1];
  assert.match(why({ why: 'base-moved', base: 'trunk', landed: [] }), /resumed · testing again, trunk moved ·/);
  assert.match(why({ ...moved, landed: ['w/A2', 'w/A3'] }), /main moved \(w\/A2, w\/A3 landed\)/);
  assert.match(why({ why: 'build-changed', landed: [] }), /resumed · testing again, the build changed ·/);
});

test('a land line stored before lands were resume points stays in its run\'s one row', () => {
  assert.deepEqual(rowWords([...worked, saidAt(10), landing(12, 'Landing: rebasing onto main and landing')]), ['Claude Opus agent · running']);
});

test('a row whose next row keeps no notes length still marks its notes only up to the next resume that does', () => {
  const msgs = threadOf('w/A1', { agents: build, lines: [...worked, saidAt(10), landStart(12), saidAt(14), rerun(16, { from: 'land', notes_from: 9 })] });
  assert.deepEqual(plain(ui.runsOf(msgs).map((r) => r.notes)), [{ from: 0, to: 9 }, null, { from: 9, to: null }]);
});

test("the notes link carries the row's section, and runsOf gives each row its part of the one notes file", () => {
  const said = (minute) => ({ ts: at(minute), who: 'love', text: 'Hm' });
  const msgs = threadOf('w/A1', { agents: build, lines: [...worked, said(10), rerun(12, { from: 'land', notes_from: 4 }), status(13, 'Fixing'), said(14), rerun(16, { from: 'orchestrator', notes_from: 9 })] });
  const [first, second] = rows(ui.threadMessages(msgs));
  assert.ok(first.includes(`href="notes.html?run=${encodeURIComponent(at(4))}"`), 'the first row opens the run');
  assert.ok(second.includes(`href="notes.html?run=${encodeURIComponent(at(4))}&amp;section=${encodeURIComponent(at(12))}"`), 'a resumed row opens its section');
  assert.deepEqual(plain(ui.runsOf(msgs).map((r) => [r.section, r.notes])), [[null, { from: 0, to: 4 }], [at(12), { from: 4, to: 9 }], [at(16), { from: 9, to: null }]]);
  assert.deepEqual(plain(ui.runsOf(threadOf('w/A1', { agents: build, lines: worked })).map((r) => r.notes)), [null], 'a run of one row marks none');
});

test('a resumed session is asked to head its new notes with the why its row reads', () => {
  assert.match(rerunBrief({ ref: 'A1', worktree: '/tree', news: [], from: 'land', pr: undefined }), /under a new heading, "## Resumed: land failed", and send it with builder notes\.$/);
  assert.match(rerunBrief({ ref: 'A1', worktree: '/tree', news: [], from: 'check', pr: undefined }), /its check failed\. .*the board then checks your build again\. .*"## Resumed: check failed"/);
  assert.match(rerunBrief({ ref: 'A1', worktree: '/tree', news: [], from: 'orchestrator', pr: undefined }), /"## Resumed: sent back"/);
  assert.match(rerunBrief({ ref: 'A1', worktree: '/tree', news: [], from: 'orchestrator', pr: 7 }), /"## Resumed: PR rework"/);
  assert.match(resumeBrief({ ref: 'A1', worktree: '/tree', cleared: 'unblocked' }), /"## Resumed: unblocked"/);
});

test("the board's resume line stores the run, where its why comes from and the notes' length at the resume", async (t) => {
  onHome(t);
  write(homeAt('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'feat: one', lane: 'progress' }] });
  const started = new Date(Date.now() - 60_000).toISOString();
  const now = new Date().toISOString();
  write(homeAt('waves', 'w', 'agents', 'A1.json'), { started, kind: 'claude', model: 'opus', done: now, handed_back: now, notes: 'w__A1-1.md', session: { id: 's1', pid: null, log: 's1.log' },
    rerun: { at: now, from: 'land', text: 'Its land failed: 2 tests' } });
  write(site('orch', 'data', 'run-notes', 'w__A1-1.md'), '# Notes\n\n- one\n- two\n');
  const taken = await store.takeRerun(site('orch'), 'w/A1');
  await taken.resumed(true);
  const line = threadFileOf().at(-1);
  assert.deepEqual([line.line, line.run, line.resume], ['builder-rerun', started, { from: 'land', notes_from: 4 }]);
  write(homeAt('waves', 'w', 'agents', 'A1.json'), { ...read(homeAt('waves', 'w', 'agents', 'A1.json')), done: now, rerun: { at: now, from: 'orchestrator', text: 'x' } });
  await (await store.takeRerun(site('orch'), 'w/A1')).resumed(false);
  assert.equal(threadFileOf().at(-1).run, undefined, 'a fresh builder in its place is a run of its own');
});
