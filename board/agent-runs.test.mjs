// docs/adr/2026-12-06-1705-every-agent-run-is-one-row-with-a-notes-log-and-waits-on-the-orchestrator.md
// docs/adr/2026-12-07-1557-a-run-is-one-line-and-its-notes-open-in-the-reader-sheet.md
// Every agent run a card launches is one line in its thread: where it is (running while it works, waiting once a
// planner's run is handed back and unanswered, failed when it died, finished), and a notes link to its notes log and its
// lines. A finished planner run waits on the orchestrator until it answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildBoard, orchestratorWaits, threadOf, RUN_WAITS_FROM, REVIEWER } from './domain.mjs';
import { builderBrief, plannerBrief, researchBrief, reviewerBrief, visualBrief, helperBrief } from './headless.mjs';
import { readRunNotes, runNotesName } from './runs.mjs';
import { board, at as homeAt, site, write, read, wave } from './board-fixture.mjs';
import { fixedDate } from '../shared/fixed-clock.mjs';

const at = (minute) => `2026-12-07T02:${String(minute).padStart(2, '0')}:00.000Z`;
const before = (minute) => `2026-12-07T00:${String(minute).padStart(2, '0')}:00.000Z`;
const built = ({ items, agents = {}, threads = {}, events = [], now = at(59) }) => buildBoard({ now: Date.parse(now), owner: {}, events, threads, working: {}, delivered: {},
  files: [{ slug: 'w', agents, itemFile: { internal: true, items } }] });
const waits = (snapshot) => orchestratorWaits(built(snapshot)).map(({ key, kind, since, next }) => [key, kind, since, next]);
const card = (item = {}) => ({ id: 'A1', title: 'One', created: at(0), phase: 'discussing', lane: 'todo', ...item });
const reviewer = (more = {}) => ({ kind: REVIEWER, model: 'opus', started: at(4), done: at(8), target: 'diff', ...more });
const research = (more = {}) => ({ kind: 'research', model: 'opus', started: at(4), done: at(8), ...more });

test('the run waits begin at RUN_WAITS_FROM, so a run that ended before it waits on nobody', () => {
  assert.ok(RUN_WAITS_FROM < at(0) && RUN_WAITS_FROM > before(0));
  assert.deepEqual(waits({ items: [card()], agents: { A1: { research: research({ started: before(4), done: before(8) }) } }, now: before(59) }).map((w) => w[1]), ['limbo']);
});

test("a finished planner run waits on the orchestrator from its end until it answers: a message, a command, a published question or another agent's start", () => {
  const agents = { A1: { research: research() } };
  const [wait] = waits({ items: [card()], agents });
  assert.deepEqual(wait.slice(0, 3), ['w/A1', 'run', at(8)]);
  assert.match(wait[3], /^Reply to Claude Opus research's output: read its lines and notes log in the thread, then answer it in the thread, brief the next agent, or decline it in a thread line$/);
  const answered = (line) => waits({ items: [card()], agents, threads: { 'w/A1': [line] } }).map((w) => w[1]);
  assert.ok(!answered({ ts: at(9), who: 'claude', text: 'Filed the answer in the notes.' }).includes('run'), 'a message');
  assert.ok(!answered({ ts: at(9), who: 'claude', command: 'readied' }).includes('run'), 'a command');
  assert.ok(!answered({ ts: at(9), who: 'claude', kind: 'hub', line: 'questions-added', text: '1 question added' }).includes('run'), 'a published question');
  assert.ok(answered({ ts: at(9), who: 'claude', kind: 'hub', line: 'planner-unasked', text: 'x' }).includes('run'), "the board's own line answers nothing");
  assert.ok(answered({ ts: at(9), who: 'love', text: 'And?' }).includes('run'), "the owner's words answer nothing");
  assert.ok(answered({ ts: at(7), who: 'claude', text: 'Earlier' }).includes('run'), 'a line from before its end');
  const next = { A1: { research: research(), 'grill-2': { kind: 'grill', model: 'opus', started: at(9) } } };
  assert.ok(!waits({ items: [card()], agents: next }).some((w) => w[1] === 'run'), 'a later agent');
  const said = (reply) => ({ id: 'm1', ts: at(6), kind: 'item-message', data: { key: 'w/A1', text: 'Look at this' }, reply });
  assert.ok(!waits({ items: [card()], agents, events: [said({ md: 'Read it.', at: at(9) })] }).some((w) => w[1] === 'run'), 'a reply to the owner');
  assert.ok(waits({ items: [card()], agents, events: [said({ md: 'Earlier.', at: at(7) })] }).some((w) => w[1] === 'run'), 'a reply from before its end');
});

test("a finished reviewer's run wait says to fold its findings into the notes; a builder's run has its own calls and land waits instead", () => {
  const [wait] = waits({ items: [card()], agents: { A1: { 'reviewer-1': reviewer() } } });
  assert.deepEqual(wait.slice(0, 3), ['w/A1', 'run', at(8)]);
  assert.match(wait[3], /^A1's reviewer posted its findings: fold them into the notes, then reply w\/A1\./);
  assert.ok(!waits({ items: [card({ lane: 'progress' })], agents: { A1: { main: { kind: 'claude', model: 'opus', started: at(4), done: at(8) } } } }).some((w) => w[1] === 'run'));
  assert.deepEqual(waits({ items: [card({ lane: 'done', closed_at: at(9) })], agents: { A1: { 'reviewer-1': reviewer() } } }), [], 'a Done card');
});

test("the thread marks a finished planner run waiting until the orchestrator answers it, carries its notes log, and folds a reviewer's findings into its run", () => {
  const agents = { 'reviewer-1': reviewer({ notes: 'w__A1-1.md' }) };
  const findings = { ts: at(7), who: 'reviewer', kind: REVIEWER, text: '1 finding on the diff', findings: [{ severity: 'high', at: 'a.mjs:1', text: 'Breaks.' }] };
  const msgs = threadOf('w/A1', { agents, lines: [findings] });
  const runLines = msgs.filter((m) => m.run === at(4));
  assert.deepEqual(runLines.map((m) => m.kind), ['agent', REVIEWER, 'agent']);
  assert.equal(runLines[0].notes, 'w__A1-1.md');
  assert.equal(runLines.at(-1).waiting, true);
  const answered = threadOf('w/A1', { agents, lines: [findings, { ts: at(9), who: 'claude', text: 'Sent finding 1 back.' }] });
  assert.equal(answered.find((m) => m.kind === 'agent' && m.finished).waiting, false);
  const old = threadOf('w/A1', { agents: { 'reviewer-1': reviewer({ started: before(4), done: before(8) }) } });
  assert.equal(old.find((m) => m.kind === 'agent' && m.finished).waiting, false, 'a run from before the run waits');
});

// The page's helpers, in a sandbox as ui.test.mjs loads them.
const NOW = Date.parse(at(10));
const context = vm.createContext({ Date: fixedDate(() => NOW), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const textOf = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const rowOf = (html) => /<div class="msg status-line run-row[^"]*">.*?<\/div>/.exec(html)?.[0] ?? '';
const classOf = (html) => /class="msg status-line ([^"]*)"/.exec(rowOf(html))[1];

// docs/adr/2026-12-07-1557-a-run-is-one-line-and-its-notes-open-in-the-reader-sheet.md
test('a waiting run is one line reading waiting, counted from its end, with its notes link; its findings draw only in its notes', () => {
  const agents = { 'reviewer-1': reviewer({ notes: 'w__A1-1.md' }) };
  const findings = { ts: at(7), who: 'reviewer', kind: REVIEWER, text: '1 finding on the diff', findings: [{ severity: 'high', at: 'a.mjs:1', text: 'Breaks.' }] };
  const html = ui.threadMessages(threadOf('w/A1', { agents, lines: [findings] }));
  assert.equal(html.match(/run-row/g).length, 1);
  assert.doesNotMatch(html, /<details|class="msg reviewer"/, 'no fold, and the findings are not in the thread');
  assert.equal(classOf(html), 'run-row waiting reviewer');
  assert.match(textOf(rowOf(html)), /^Reviewer · waiting \(2m\) · notes · \d+:\d\d [ap]m$/);
  assert.ok(rowOf(html).includes('<a class="run-notes" href="notes.html?run=2026-12-07T02%3A04%3A00.000Z">notes</a>'), 'notes opens the run by its start');
  const answered = ui.threadMessages(threadOf('w/A1', { agents, lines: [findings, { ts: at(9), who: 'claude', text: 'Sent it back.' }] }));
  assert.match(textOf(rowOf(answered)), /^Reviewer · finished · notes · /);
  assert.equal(classOf(answered), 'run-row finished reviewer');
});

test('a working run reads running, counted from its start, and every run has its notes link, with a notes log or not', () => {
  const agents = { main: { kind: 'research', model: 'opus', started: at(4) } };
  const html = ui.threadMessages(threadOf('w/A1', { agents }));
  assert.match(textOf(rowOf(html)), /^Claude Opus research · running \(6m\) · notes · \d+:\d\d [ap]m$/);
  assert.match(rowOf(html), /class="run-notes"/);
  assert.match(rowOf(html), /it-pulse/, 'a running run pulses');
  const live = ui.threadMessages(threadOf('w/A1', { agents: { 'reviewer-1': reviewer({ done: null }) } }));
  assert.match(textOf(rowOf(live)), /^Reviewer · running \(6m\) · notes/);
});

test('a run that died reads failed in red in its own line, whether or not the orchestrator has answered it yet', () => {
  const agents = { 'research-1': research({ started: at(4), done: at(8) }) };
  const ended = { ts: at(8), who: 'claude', kind: 'hub', line: 'planner-ended', run: at(4), text: 'Research ended after 4 m: its process crashed' };
  const html = ui.threadMessages(threadOf('w/A1', { agents, lines: [ended] }));
  assert.equal(html.match(/run-row/g).length, 1, 'the failed line joins its run');
  assert.doesNotMatch(html, /ended after/, 'the ended line draws only in the notes');
  assert.match(textOf(rowOf(html)), /^Claude Opus research · failed · notes · /);
  assert.match(classOf(html), /^run-row failed fault/);
  const answered = ui.threadMessages(threadOf('w/A1', { agents, lines: [ended, { ts: at(9), who: 'claude', text: 'Saw it.' }] }));
  assert.match(textOf(rowOf(answered)), /^Claude Opus research · failed · notes · /);
});

test("a builder that died with its record open reads failed in its line", () => {
  const agents = { main: { kind: 'claude', model: 'opus', started: at(4) } };
  const ended = { ts: at(8), who: 'claude', kind: 'hub', line: 'planner-ended', run: at(4), text: 'Builder ended after 4 m: its process ended without a result' };
  const html = ui.threadMessages(threadOf('w/A1', { agents, lines: [ended] }));
  assert.equal(html.match(/run-row/g).length, 1);
  assert.match(textOf(rowOf(html)), /^Claude Opus implementer · failed · notes · \d/);
});

test('runsOf gives each run of a thread its lines, state and notes file, oldest first', () => {
  const agents = { 'research-1': research({ started: at(2), done: at(3), notes: 'w__A1-2.md' }), main: { kind: 'claude', model: 'opus', started: at(4) } };
  const runs = ui.runsOf(threadOf('w/A1', { agents, lines: [{ ts: at(5), who: 'claude', kind: 'status', text: 'Testing' }] }));
  assert.deepEqual(JSON.parse(JSON.stringify(runs.map((r) => [r.run, r.agent, r.state, r.notes]))), [[at(2), 'Claude Opus research', 'finished', 'w__A1-2.md'], [at(4), 'Claude Opus implementer', 'running', null]]);
});

test('builder notes keeps the open run its notes log, named for the card and run, and refuses a run that is not open', async () => {
  write(homeAt('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'progress' }] });
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--agent', 'bench', '--kind', 'bench')).code, 0);
  const notes = homeAt('notes-draft.md');
  write(notes, '# Bench notes\n\n## Plan\n- Measure it\n');
  const result = await board('builder', 'notes', 'w/A1', '--site', 'orch', '--agent', 'bench', '--file', notes);
  assert.equal(result.code, 0, result.err);
  const record = read(homeAt('waves', 'w', 'agents', 'A1@bench.json'));
  assert.equal(record.notes, runNotesName('w/A1', record.started));
  assert.match(record.notes, /^w__A1-\d+\.md$/);
  assert.equal(fs.readFileSync(site('orch', 'data', 'run-notes', record.notes), 'utf8'), '# Bench notes\n\n## Plan\n- Measure it\n');
  assert.equal(await readRunNotes(site('orch'), record.notes), '# Bench notes\n\n## Plan\n- Measure it\n');
  const done = await board('builder', 'done', 'w/A1', '--agent', 'bench', '--next', 'Review');
  assert.equal(done.code, 0, done.err);
  assert.match((await board('builder', 'notes', 'w/A1', '--site', 'orch', '--agent', 'bench', '--file', notes)).err, /needs an open builder record/);
});

test('readRunNotes reads a run notes file by name only', async () => {
  for (const bad of ['../board.json', 'a/b.md', '.hidden.md', 'notes.txt', '']) await assert.rejects(readRunNotes(site('orch'), bad), /run notes file/, bad);
  assert.equal(await readRunNotes(site('orch'), 'w__Z9-1.md'), null);
});

test('every agent brief but the lander and the rebase run keeps a notes log with builder notes', () => {
  const card = { route: 'r', key: 'r/T-1', ref: 'T-1', title: 'feat: one', notes: '/n.md', thread: '/t.jsonl', repo: '/repo', worktree: '/wt', base: 'main', agent: 'a1', brief: { heading: 'Brief for round 1', text: 'Look at it' } };
  const briefs = {
    builder: builderBrief(card), grill: plannerBrief({ ...card, kind: 'grill' }), research: researchBrief(card), visual: visualBrief(card),
    reviewer: reviewerBrief({ ...card, target: 'diff' }), helper: helperBrief({ ...card, task: 'Measure', writes: false, cwd: '/repo' }),
  };
  for (const [kind, brief] of Object.entries(briefs)) assert.match(brief, /builder notes r\/T-1 (--agent a1 )?--file <notes\.md>/, kind);
  assert.match(briefs.reviewer, /builder notes r\/T-1 --agent a1 --file/);
});
