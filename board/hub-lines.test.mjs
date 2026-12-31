import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HUB_LINES, TONES, asDrawn, keptDetail, keptInputs, oneLineOf, reasonOf, saysSame, hubLineOf, hubLine, hubText, detailOf, lineOf, ranFor } from './hub-lines.mjs';
import { fillRefs } from '../shared/refs.mjs';
import { startTitleBrief, startTitleFault } from './commit-message.mjs';
import { boardCss as css } from './board-css.mjs';
import { LINES } from './requests.mjs';
import { WAIT_KINDS } from './wait-kinds.mjs';

// docs/adr/2026-12-23-0900-one-table-says-which-waits-and-events-wake-the-orchestrator.md
test('every red status line names the wait that carries its fault, or says it has none', () => {
  for (const [name, kind] of Object.entries(HUB_LINES)) {
    if (kind.fault)assert.ok(Object.hasOwn(kind, 'wait'), `${name} is red and names no wait: say which wait carries it, or wait: null`);
    if (kind.wait) assert.ok(Object.hasOwn(WAIT_KINDS, kind.wait), `${name} names a ${kind.wait} wait, which has no row in WAIT_KINDS`);
  }
});

// Every input a kind doesn't bound in its longest is as long as an error, a path or a title can be. unbounded, when
// given, collects the inputs a kind read that its longest leaves unbounded.
const UNBOUNDED = 'x'.repeat(3000);
const longestInputs = (kind, unbounded = new Set()) => new Proxy(kind.longest || {}, { get: (t, k) => (k in t ? t[k] : (unbounded.add(k), UNBOUNDED)), has: () => true });
// A kind's words at its longest inputs as the thread reads them, each ref written out in its long form.
const longestWords = (kind, unbounded) => {
  const { text, refs } = lineOf(kind, longestInputs(kind, unbounded));
  return fillRefs(text, refs);
};

// [A status line shows its full text](../docs/adr/2026-12-22-1828-a-status-line-shows-its-full-text.md)
test('every status line kind says its inputs whole at any length, with no ellipsis added', () => {
  for (const [name, kind] of Object.entries(HUB_LINES)) {
    const unbounded = new Set();
    const words = longestWords(kind, unbounded);
    assert.ok(words.length > 0, name);
    assert.equal(typeof kind.mark, 'string', name);
    assert.ok(!words.includes('…'), `${name} cuts its words`);
    if (unbounded.size) assert.ok(words.includes(UNBOUNDED), `${name} says an unbounded input whole`);
  }
});

test('a stored line keeps its words whole, its line breaks too, and folds its detail only when that says more than the words', () => {
  const why = `first line\n${'y'.repeat(3000)}\nEND`;
  assert.equal(hubText('builder-rerun', { text: why }), `Resumed: ${why}`);
  assert.deepEqual(keptDetail('builder-rerun', { text: why }), { detail: why, fold: false });
  assert.deepEqual(keptDetail('planner-unasked', { kind: 'grill' }), { detail: 'grill', fold: false });
  assert.equal(keptDetail('run-failed', { code: 1, why }).fold, true);
  assert.equal(keptDetail('tool-denied', { tool: 'Bash', input: { command: 'ls' }, reason: 'no' }).fold, true);
  assert.equal(keptDetail('build-refused', { why, brief: 'its title is wrong' }).fold, true);
  assert.equal(keptDetail('build-refused', { why }).fold, false);
  assert.deepEqual(keptDetail('host-busy'), {});
});

// [A failure's line says why, with the whole error folded under it](../docs/adr/2026-12-24-1000-a-failures-line-says-why-with-the-whole-error-folded.md)
test("every fault that gives an error says its first line, however long, and folds the whole of one that says more", () => {
  const long = 'x'.repeat(3000);
  const kinds = Object.entries(HUB_LINES).filter(([, kind]) => kind.reason);
  for (const name of ['ticket-failed', 'push-failed', 'run-failed', 'land-failed', 'merge-refused', 'check-failed', 'review-request-refused', 'review-withdraw-refused', 'post-failed', 'post-dropped', 'planner-ended', 'check-broken']) assert.ok(kinds.some(([k]) => k === name), name);
  for (const [name, kind] of kinds) {
    // The error under both names a kind takes it by.
    const of = (error, whole) => ({ ...kind.longest, error, why: error, whole });
    const many = `\n${long}\nsecond\n${long}END`;
    const words = hubText(name, of(many));
    assert.ok(words.endsWith(long) && !words.includes('second'), name);
    assert.deepEqual(keptDetail(name, of(many)), { detail: many.trim(), fold: true, reason: long }, name);
    assert.deepEqual(keptDetail(name, of('boom.')), { detail: 'boom.', fold: false }, `${name}: one line folds nothing`);
    assert.ok(hubText(name, of('boom.')).endsWith('boom'), `${name} ends with no period`);
    assert.deepEqual(keptDetail(name, of('o/r#3: boom', 'boom\n')), { detail: 'boom', fold: false }, `${name}: the words hold the whole error`);
    assert.deepEqual(keptDetail(name, of('GitHub gave no reason', 'Command failed: gh x')), { detail: 'Command failed: gh x', fold: true, reason: 'GitHub gave no reason' }, name);
    assert.deepEqual(keptDetail(name, of(undefined)), {}, `${name}: no error, no detail`);
  }
  assert.equal(hubText('run-failed', { code: 1, whole: 'a\nb' }), 'Build failed (exit 1)');
  assert.deepEqual(keptDetail('run-failed', { code: 1, whole: 'a\nb' }), { detail: 'a\nb', fold: true });
  assert.equal(reasonOf({ detail: 'a\nb', fold: true, reason: 'a' }), 'a');
  assert.equal(reasonOf({ detail: 'a' }), 'a', 'a line stored before it kept its reason');
});

test('a line is drawn whole: its words alone where they hold its detail, and one stored cut from its kind\'s lead and its detail', () => {
  const at = (line, more) => ({ kind: 'hub', line, ...more });
  const drawn = (m) => { const { text, detail } = asDrawn(m); return { text, detail }; };
  assert.deepEqual(drawn(at('land-failed', { text: 'Not merged: a\nb', detail: 'a\nb', fold: false })), { text: 'Not merged: a\nb', detail: undefined });
  assert.deepEqual(drawn(at('run-failed', { text: 'Serve failed (exit 1)', detail: 'out', fold: true })), { text: 'Serve failed (exit 1)', detail: 'out' });
  // Stored before fold was, when the words were cut to 100 characters.
  const long = `${'z'.repeat(1500)}\n${os.homedir()}/END`;
  assert.deepEqual(drawn(at('builder-rerun', { text: 'Resumed: zzz…', detail: long })), { text: `Resumed: ${'z'.repeat(1500)}\n~/END`, detail: undefined });
  assert.equal(drawn(at('builder-told', { text: 'Passed to the builder: zzz…', detail: long })).detail, undefined);
  assert.deepEqual(drawn(at('planner-unasked', { text: 'Its grill planner ended', detail: 'grill' })), { text: 'Its grill planner ended', detail: undefined });
  assert.deepEqual(drawn(at('run-failed', { text: 'Serve failed (exit 1)', detail: 'out' })), { text: 'Serve failed (exit 1)', detail: 'out' });
  // Its lead names a ticket, which only its cut words hold.
  assert.deepEqual(drawn(at('ticket-failed', { text: "Couldn't close {ref1} on GitHub: bo…", detail: 'boom' })), { text: "Couldn't close {ref1} on GitHub: bo…", detail: 'boom' });
  assert.equal(oneLineOf(at('build-refused', { text: "Couldn't start: a\n  b", detail: 'a\n  b', fold: false })), "Couldn't start: a b");
  assert.deepEqual(asDrawn({ kind: 'status', fault: true, text: 'Auto mode denied action', detail: 'ls' }), { kind: 'status', fault: true, text: 'Auto mode denied action', detail: 'ls' });
});

// [A ticket line names its source and links its issue, and no status line ends in a period](../docs/adr/2026-11-28-0230-a-ticket-line-names-its-source-and-links-its-issue.md)
test('no status line kind ends with a period, at its longest inputs', () => {
  for (const [name, kind] of Object.entries(HUB_LINES)) {
    const words = longestWords(kind);
    assert.ok(!words.endsWith('.'), `${name} ends with a period: ${words}`);
    assert.ok(!words.includes('. '), `${name} joins two sentences with a period: ${words}`);
  }
});

test('the lines that once joined two sentences read as one', () => {
  assert.equal(hubText('paused', { words: 'usage limit' }), 'Paused at usage limit');
  assert.equal(hubText('paused', { words: 'blocked by ENG-1' }), 'Paused: blocked by ENG-1');
  assert.equal(hubText('check-passed', { found: 'it is live' }), 'Check passed: it is live');
  assert.equal(hubText('release-published', { version: '0.25.0', target: 'npm' }), 'Published 0.25.0 to npm');
  assert.equal(hubText('release-published', { version: '0.25.0' }), 'Published 0.25.0');
  assert.equal(hubText('lander-handoff', { why: 'tests failed' }), 'Not merged yet: tests failed');
  assert.equal(hubText('land-failed', { why: 'main moved' }), 'Not merged: main moved');
  assert.equal('cant-start-yet' in HUB_LINES, false);
});

test('each ticket line names the source its ticket is in, GitHub or Linear, and the ticket in full', () => {
  const github = { ticket: { type: 'issue', project: 'o/r', id: 1243 }, source: 'github' }, linear = { ticket: { type: 'linear', project: 'ENG', id: 12 }, source: 'linear' };
  assert.equal(hubText('ticket-made', github), 'Created ticket o/r#1243 on GitHub');
  assert.equal(hubText('ticket-assigned', github), 'Assigned o/r#1243 to you on GitHub');
  assert.equal(hubText('ticket-moved', { ...linear, state: 'In Progress' }), 'Moved ENG-12 to In Progress on Linear');
  assert.equal(hubText('ticket-moved', { ...linear, state: 'In Progress', assigned: true }), 'Assigned ENG-12 to you and moved it to In Progress on Linear');
  assert.equal(hubText('ticket-left', github), 'Left o/r#1243 as it is on GitHub: assigned to someone else');
  assert.equal(hubText('ticket-placed', { ...linear, state: 'Icebox', backlog: true }), 'Moved to Backlog: ENG-12 is in Icebox on Linear');
  assert.equal(hubText('ticket-placed', { ...linear, state: 'Todo', backlog: false }), 'Moved to Discussing: ENG-12 is in Todo on Linear');
  assert.equal(hubText('ticket-commented', github), 'Commented on o/r#1243 on GitHub');
  assert.equal(hubText('ticket-closed', github), 'Closed o/r#1243 on GitHub');
  assert.equal(hubText('ticket-closed', { ...linear, state: 'Done' }), 'Closed ENG-12: moved to Done on Linear');
  assert.equal(hubText('ticket-failed', { ...github, why: 'boom' }), "Couldn't close o/r#1243 on GitHub: boom");
  assert.equal(hubText('ticket-failed', { ...linear, to: 'In Progress', why: 'boom' }), "Couldn't move ENG-12 to In Progress on Linear: boom");
  assert.equal(hubText('ticket-failed', { ...github, comment: true, why: 'boom' }), "Couldn't comment on o/r#1243 on GitHub: boom");
  // A GitHub board with no repo has no full form for its ticket, so its line names it as stored.
  assert.equal(hubText('ticket-closed', { ticket: '#1243', source: 'github' }), 'Closed #1243 on GitHub');
});

// docs/adr/2026-12-08-0800-the-boards-own-lines-and-commits-name-each-ref-in-full.md
test("a line naming a PR, issue or ticket holds it as {refN} with the ref stored beside it, as an agent's line does", () => {
  const pr = { type: 'pr', project: 'o/r', id: 7 }, other = { type: 'pr', project: 'x/y', id: 61 };
  assert.deepEqual(hubLine('pr-found', { pr, branch: 'kickflip/A1' }), { text: 'Found PR {ref1} on branch kickflip/A1', refs: [pr] });
  assert.deepEqual(hubLine('ci-passed', { pr }), { text: 'CI passed, so PR {ref1} is marked ready for review', refs: [pr] });
  assert.equal(hubText('fix-run-started', { pr, failing: 'test' }), 'PR o/r#7 has red CI, so its builder starts a fix: test');
  assert.equal(hubText('fix-run-failed', { pr, error: 'boom' }), "PR o/r#7 has red CI, but its fix run couldn't start: boom");
  assert.equal(hubText('review-request-refused', { who: 'Ann', pr, error: 'not a collaborator' }), "Couldn't ask Ann to review PR o/r#7: not a collaborator");
  assert.equal(hubText('rebase-requested', { pr, base: 'main' }), 'Rebase requested: PR o/r#7 conflicts with main');
  assert.equal(hubText('rebase-failed', { pr, error: 'boom' }), "PR o/r#7 conflicts, but the rebase run couldn't start: boom");
  assert.deepEqual(hubLine('unblocked-merged', { card: other }), { text: 'Unblocked: {ref1} merged', refs: [other] });
  assert.deepEqual(hubLine('unblocked-pr-closed', { card: other }), { text: 'Unblocked: {ref1} closed without merging', refs: [other] });
  assert.deepEqual(hubLine('merged', { prs: [pr, other], many: true }), { text: 'Merged PRs {ref1}, {ref2}', refs: [pr, other] });
  assert.deepEqual(hubLine('merged', { prs: [pr] }), { text: 'Merged PR {ref1}', refs: [pr] });
  assert.deepEqual(hubLine('merged', { prs: [] }), { text: 'Merged', refs: [] });
  assert.deepEqual(hubLine('prs-closed', { prs: [pr] }), { text: 'Closed: {ref1} closed unmerged', refs: [pr] });
  assert.deepEqual(hubLine('prs-unmerged', { prs: [pr, other] }), { text: '{ref1}, {ref2} closed without merging, so this task waits for your Done', refs: [pr, other] });
  assert.deepEqual(hubLine('prs-merged-before', { prs: [pr, other], many: true }), { text: '{ref1}, {ref2} merged before they were put on this task, so it waits for your Done', refs: [pr, other] });
  // A ref read twice is placed once; a line with none stores none.
  assert.deepEqual(hubLine('ticket-closed', { ticket: pr, source: 'github' }), { text: 'Closed {ref1} on GitHub', refs: [pr] });
  assert.deepEqual(hubLine('held-ended'), { text: 'Resumed', refs: [] });
  const long = { type: 'pr', project: `o/${'r'.repeat(60)}`, id: 1 };
  assert.deepEqual(hubLine('ci-passed', { pr: long }), { text: 'CI passed, so PR {ref1} is marked ready for review', refs: [long] }, 'a long line is written');
  assert.throws(() => hubLine('held', { words: ' ' }), /the "held" status line is empty/);
});

// [The page and the board compare stored fields, never drawn words](../docs/adr/2026-12-21-0125-the-page-and-the-board-compare-stored-fields-never-drawn-words.md)
test('a line written once per change keeps its inputs, which say whether the next is the same whatever its words', () => {
  const line = (kind, inputs) => ({ line: kind, text: 'Any words', ...keptInputs(kind, inputs) });
  const held = line('held', { words: 'host busy' });
  assert.equal(saysSame(held, 'held', { words: 'host busy' }), true);
  assert.equal(saysSame(held, 'held', { words: 'usage pause' }), false);
  assert.equal(saysSame(line('host-busy', {}), 'planner-held', {}), false);
  assert.equal(saysSame(line('host-busy', {}), 'host-busy', {}), true);
  assert.equal(saysSame(undefined, 'host-busy', {}), false);
  assert.deepEqual(keptInputs('merged', { prs: [] }), {}, 'a line written every time keeps none');
});

test('a run that died reads "ended after", how long it ran, and a launch that never ran reads "Couldn\'t start"', () => {
  assert.equal(hubText('planner-ended', { kind: 'reader', after: ranFor(206000), error: 'its process crashed' }), 'Reader ended after 3 m: its process crashed');
  assert.equal(hubText('planner-failed', { kind: 'reader', error: 'no slot' }), "Couldn't start the reader: no slot");
  assert.deepEqual([ranFor(40000), ranFor(180000), ranFor(3900000)], ['40 s', '3 m', '1 h 5 m']);
});

// [A message between agents shows its summary, and a status line's length is asked for, not enforced](../docs/adr/2026-12-24-1230-a-message-between-agents-shows-its-summary-and-a-lines-length-is-asked-for.md)
test('a resumed build says who sent it back, or what its land or check hit, from the stored fields', () => {
  const resumed = (inputs) => hubText('builder-rerun', { text: 'Its land failed: the words', ...inputs });
  assert.equal(resumed({ from: 'orchestrator', text: 'Make it a button' }), 'Resumed: sent back by the orchestrator');
  assert.equal(resumed({ from: 'land', hit: { base: 'main', files: ['board/runs.mjs'] } }), 'Resumed: its merge conflicts with main in runs.mjs');
  assert.equal(resumed({ from: 'land', hit: { base: 'main', files: ['board/runs.mjs', 'hub/hub.mjs'] } }), 'Resumed: its merge conflicts with main in runs.mjs, hub.mjs');
  assert.equal(resumed({ from: 'check', hit: { tests: ['a holds'] } }), 'Resumed: its check failed on 1 test: a holds');
  assert.equal(resumed({ from: 'land', hit: { tests: ['a holds', 'b holds'] } }), 'Resumed: its merge failed on 2 tests: a holds; b holds');
  assert.equal(resumed({ from: 'check', hit: { error: 'exit 1' } }), 'Resumed: its check failed: exit 1');
  assert.equal(resumed({ from: 'land' }), 'Resumed: Its land failed: the words', 'a refusal that keeps none says its words');
});

test('words passed to a builder show their summary whole, short or long, over the whole message, and with none the message', () => {
  const text = 'Use the button design.\n\nThe sheet is gone.';
  for (const summary of ['Use the button', 'y'.repeat(300)]) {
    assert.equal(hubText('builder-told', { text, summary }), `Passed to the builder: ${summary}`);
    assert.deepEqual(keptDetail('builder-told', { text, summary }), { detail: text, fold: true });
  }
  assert.equal(hubText('builder-told', { text }), `Passed to the builder: ${text}`);
  assert.deepEqual(keptDetail('builder-told', { text }), { detail: text, fold: false });
});

test('a land that left the owner’s folder behind says why, plainly that the hub runs older code when it runs from there, and its detail names every file whatever their number', () => {
  const files = Array.from({ length: 300 }, (_, i) => `board/a-file-${i}.mjs`);
  const at = { base: 'main', folder: '/dev/kickflip', onto: 'kickflip/base/hub', files: ['a.txt'], split: false, why: 'git said so', hub: false };
  assert.equal(hubText('folder-behind', at), 'Merged, but your folder is behind main: your edits are in the way in a.txt');
  assert.equal(hubText('folder-behind', { ...at, hub: true }), 'Merged, but the hub runs older code than main: your edits are in the way in a.txt');
  assert.equal(hubText('folder-behind', { ...at, files: [], split: true }), 'Merged, but your folder is behind main: its main has commits of its own');
  assert.equal(hubText('folder-behind', { ...at, files: [] }), 'Merged, but your folder is behind main: git said so');
  const detail = detailOf('folder-behind', { ...at, files, hub: true });
  assert.match(detail, /^\/dev\/kickflip is behind main\. The hub runs from this folder, so it runs older code than main until the folder catches up\.\n/);
  assert.ok(files.every((file) => detail.includes(file)));
  assert.match(detailOf('folder-behind', { ...at, files: [], split: true }), /git -C \/dev\/kickflip merge kickflip\/base\/hub$/);
});

test('a build refused for its title reads the reason first and whole at any title, and its detail keeps the title and the retitle', () => {
  const long = 'x'.repeat(5000);
  for (const card of [{ title: long }, { title: `feat: ${long}`, type: 'feat' }, { title: `ask(board): ${long}?`, type: 'ask' }, { title: 'One' }]) {
    const inputs = { why: startTitleFault('w/A1', card), brief: startTitleBrief(card) };
    const words = hubText('build-refused', inputs);
    assert.ok(!words.includes('…'), words);
    assert.match(words, /^Couldn't start: its title .+; retitle it$/);
    assert.match(detailOf('build-refused', inputs), /; retitle it with item set w\/A1 --title "<type>\(<scope>\): <summary>" before it goes into In Progress$/);
  }
  const one = { why: startTitleFault('w/A1', { title: 'One' }), brief: startTitleBrief({ title: 'One' }) };
  assert.equal(hubText('build-refused', one), "Couldn't start: its title isn't <type>(<scope>): <summary>; retitle it");
  assert.equal(detailOf('build-refused', one), one.why);
  // A refusal with no brief reads its reason.
  assert.equal(hubText('build-refused', { why: "it's held" }), "Couldn't start: it's held");
});

test('every mark a status line kind names has an icon in ui.js MARK_ICONS', () => {
  const ui = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'public', 'ui.js'), 'utf8');
  const icons = /const MARK_ICONS = \{([\s\S]*?)\n  \};/.exec(ui)[1];
  const commands = new Set(Object.values(LINES).map((l) => l.words));
  for (const mark of new Set(Object.values(HUB_LINES).map((k) => k.mark))) {
    assert.ok(commands.has(mark) ||icons.includes(`'${mark}':`) || new RegExp(`\\b${mark}:`).test(icons), `no icon for ${mark}`);
  }
});

test('the host-busy hold reads in the owner\'s words, and a path reads whole, from ~ in the home folder', () => {
  assert.equal(hubText('host-busy'), 'Paused: host is busy, work will resume when the host recovers');
  assert.equal(hubText('unblocked', { lifted: '#12' }), 'Unblocked: #12');
  assert.equal(hubText('land-failed', { why: `${os.homedir()}/repo is gone` }), 'Not merged: ~/repo is gone');
  const spawned = `spawn /var/folders/${'q'.repeat(80)}/no-such-claude ENOENT`;
  assert.equal(hubText('land-failed', { why: spawned }), `Not merged: ${spawned}`);
  assert.throws(() => hubText('no-such-kind'), /no status line kind "no-such-kind"/);
});

test('a fault line with an error keeps the whole error as its detail, at any length', () => {
  assert.equal(detailOf('run-failed', { code: 1 }), '');
  assert.equal(detailOf('land-failed', { why: 'main moved' }), 'main moved');
  assert.equal(detailOf('host-busy'), '');
  assert.equal(detailOf('push-failed', { base: 'main', error: `${'a'.repeat(3000)}END` }), `${'a'.repeat(3000)}END`);
  assert.equal(detailOf('run-failed', { code: 1, whole: `${'a'.repeat(3000)}\nEND` }), `${'a'.repeat(3000)}\nEND`);
  for (const [name, kind] of Object.entries(HUB_LINES)) if (kind.fault && kind.detail) assert.ok(kind.detail(longestInputs(kind)), name);
});

// docs/adr/2026-11-15-0100-every-thread-status-line-takes-its-colour-from-one-tone-map.md
test('every status line kind has a tone: a fault is red from its fault flag, every other kind names one of the five others, so a new kind fails until it has a colour', () => {
  for (const [name, kind] of Object.entries(HUB_LINES)) {
    if (kind.fault) assert.equal(kind.tone, undefined, `${name} is red from its fault flag`);
    else assert.ok(TONES.includes(kind.tone) && kind.tone !== 'red', `${name} has no tone`);
    assert.equal(hubLineOf({ line: name }).tone, kind.fault ? 'red' : kind.tone, name);
  }
  assert.deepEqual(Object.fromEntries(['merged', 'ci-passed', 'pulled', 'new-question', 'paused', 'merge-blocked', 'host-busy', 'prs-closed', 'build-refused', 'notes-shared'].map((k) => [k, hubLineOf({ line: k }).tone])),
    { merged: 'purple', 'ci-passed': 'green', pulled: 'orange', 'new-question': 'blue', paused: 'grey', 'merge-blocked': 'blue', 'host-busy': 'grey', 'prs-closed': 'grey', 'build-refused': 'red', 'notes-shared': 'red' });
  assert.equal(hubLineOf({ line: 'gone-kind' }).tone, undefined);
});

// docs/adr/2026-12-10-0115-block-lines-read-blue-and-staged-orange.md
test('a block or unblock line reads blue, like the blocked footer; a hold, a pause or a waiting builder keeps its tone', () => {
  const block = ['unblocked', 'unblocked-done', 'unblocked-closed', 'unblocked-merged', 'unblocked-pr-closed', 'hold-ended', 'blocked-pausing', 'blocked-stays', 'merge-blocked'];
  for (const name of block) assert.equal(hubLineOf({ line: name }).tone, 'blue', name);
  assert.deepEqual(Object.fromEntries(['land-waiting', 'test-waiting', 'land-held-on-base', 'land-cancelled', 'split-moved', 'paused'].map((k) => [k, hubLineOf({ line: k }).tone])),
    { 'land-waiting': 'orange', 'test-waiting': 'orange', 'land-held-on-base': 'orange', 'land-cancelled': 'orange','split-moved': 'grey', paused: 'grey' });
});

test('the CSS colours every tone a status line can take, merged purple from the shared colour constant', () => {
  for (const tone of TONES.filter((t) => t !== 'grey')) assert.match(css, new RegExp(`\\.msg\\.request\\.tone-${tone}\\s*\\{[^}]*color:`), tone);
  assert.match(css, /\.msg\.request\.tone-purple\s*\{[^}]*var\(--color-merged\)/);
});

// docs/adr/2026-11-19-0559-a-landing-cards-live-line-says-what-its-land-waits-on.md
test("a land's test wait reads Retrying once the card's newest test run was a land's and failed", async () => {
  const { landRetry } = await import('./landing-line.mjs');
  const place = "2nd in line, after #1074's tests";
  assert.equal(hubText('test-waiting', { place }), "Waiting to test: 2nd in line, after #1074's tests");
  assert.equal(hubText('test-waiting', { place, retry: true }), "Retrying: waiting to test, 2nd in line, after #1074's tests");
  const end = (phase, failed, ts = '2026-11-18T10:05:00.000Z') => ({ ts, kind: 'status', phase, test: 'end', failed, text: 'x' });
  assert.equal(landRetry([]), false);
  assert.equal(landRetry([end('landing', 6)]), true);
  assert.equal(landRetry([end('landing', 0)]), false);
  assert.equal(landRetry([end('landing', 6), { ts: '2026-11-18T10:06:00.000Z', kind: 'status', phase: 'landing', text: 'Landing: fixing a test' }]), true, "a fix in landing is still the land's retry");
  assert.equal(landRetry([end('landing', 6), end('building', 0, '2026-11-18T10:07:00.000Z')]), false, 'a later run of the builder starts afresh');
  assert.equal(landRetry([end('landing', 6), end('landing', 0, '2026-11-18T10:07:00.000Z')]), false);
});
