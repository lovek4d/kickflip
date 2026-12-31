// docs/adr/2026-12-06-1705-every-agent-run-is-one-row-with-a-notes-log-and-waits-on-the-orchestrator.md
// docs/adr/2026-12-07-1557-a-run-is-one-line-and-its-notes-open-in-the-reader-sheet.md
// Every agent run a card launches is one line in its thread: where it is (running while it works, waiting once a
// planner's run is handed back and unanswered, failed when it died, finished), and a notes link to its notes log and its
// lines. A finished planner run waits on the orchestrator until it answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildBoard, orchestratorWaits, threadOf, RUN_WAITS_FROM } from './domain.mjs';
import { REVIEWER } from './agent-kinds.mjs';
import { builderBrief, plannerBrief, readerBrief } from './agent-briefs.mjs';
import { helperBrief } from './helper-brief.mjs';
import { readRun } from './run-read.mjs';
import { subagentCounts } from './snapshot.mjs';
import { board, at as homeAt, home, site, write, read, wave } from './board-fixture.mjs';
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
  assert.deepEqual(waits({ items: [card()], agents: { A1: { research: research({ started: before(4), done: before(8) }) } }, now: before(59) }), []);
});

test('a task whose planner died waits as that run until it is answered', () => {
  const agents = { A1: { grill: { kind: 'grill', model: 'opus', started: at(4), done: at(8), failed: 'Its session ended' } } };
  const kinds = (lines = []) => waits({ items: [card()], agents, threads: { 'w/A1': lines } }).map((w) => w[1]);
  assert.deepEqual(kinds(), ['run']);
  assert.deepEqual(kinds([{ ts: at(9), who: 'claude', text: 'It ran out of usage.' }]), []);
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

test("a finished reader's run wait says to read its report and act on it; a builder's run has its own calls and land waits instead", () => {
  const reader = { kind: 'reader', model: 'sonnet', started: at(4), done: at(8), beside: true, report: 'w__A1-1.report.md' };
  const [wait] = waits({ items: [card()], agents: { A1: { 'reader-1': reader } } });
  assert.deepEqual(wait.slice(0, 3), ['w/A1', 'run', at(8)]);
  assert.match(wait[3], /^Read the Claude Sonnet reader's report, data\/run-notes\/w__A1-1\.report\.md: fold what matters into the notes/);
  assert.ok(!waits({ items: [card({ lane: 'progress' })], agents: { A1: { main: { kind: 'claude', model: 'opus', started: at(4), done: at(8) } } } }).some((w) => w[1] === 'run'));
  assert.deepEqual(waits({ items: [card({ lane: 'done', closed_at: at(9) })], agents: { A1: { 'reader-1': reader } } }), [], 'a Done card');
});

test("the thread marks a finished planner run waiting until the orchestrator answers it and folds a reviewer's findings into its run", () => {
  const agents = { 'reviewer-1': reviewer({ notes: 'w__A1-1.md' }) };
  const findings = { ts: at(7), who: 'reviewer', kind: REVIEWER, text: '1 finding on the diff', findings: [{ severity: 'high', at: 'a.mjs:1', text: 'Breaks.' }] };
  const msgs = threadOf('w/A1', { agents, lines: [findings] });
  const runLines = msgs.filter((m) => m.run === at(4));
  assert.deepEqual(runLines.map((m) => m.kind), ['agent', REVIEWER, 'agent']);
  assert.equal(runLines[0].notes, undefined, 'the page reads the notes by run, never by file');
  assert.equal(runLines.at(-1).waiting, true);
  const answered = threadOf('w/A1', { agents, lines: [findings, { ts: at(9), who: 'claude', text: 'Sent finding 1 back.' }] });
  assert.equal(answered.find((m) => m.kind === 'agent' && m.finished).waiting, false);
  const old = threadOf('w/A1', { agents: { 'reviewer-1': reviewer({ started: before(4), done: before(8) }) } });
  assert.equal(old.find((m) => m.kind === 'agent' && m.finished).waiting, false, 'a run from before the run waits');
});

// The page's helpers, in a sandbox as ui.test.mjs loads them.
const NOW = Date.parse(at(10));
const context = vm.createContext({ Date: fixedDate(() => NOW), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-timed-lines.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-run-activity.js', 'ui-threads.js', 'ui-markdown.js']) {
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

test('a running run reads working, counted from its start, and every run has its notes link, with a notes log or not', () => {
  const agents = { main: { kind: 'research', model: 'opus', dispatched: 'hub', started: at(4) } };
  const html = ui.threadMessages(threadOf('w/A1', { agents }));
  assert.match(textOf(rowOf(html)), /^Claude Opus research · working \(6m\) · notes · stop · \d+:\d\d [ap]m$/);
  assert.match(rowOf(html), /class="run-notes"/);
  assert.match(rowOf(html), /it-pulse/, 'a running run pulses');
  const live = ui.threadMessages(threadOf('w/A1', { agents: { 'reviewer-1': reviewer({ done: null }) } }));
  assert.match(textOf(rowOf(live)), /^Reviewer · working \(6m\) · notes/);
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

test('a run takes the tone of its newest line, so a colour on that line colours the whole run line', () => {
  const agents = { main: { kind: 'claude', model: 'opus', started: at(4) } };
  const blue = { ts: at(6), who: 'claude', kind: 'hub', line: 'reminder-set', when: 'needs-you', run: at(4), text: 'Reminder set' };
  assert.equal(classOf(ui.threadMessages(threadOf('w/A1', { agents, lines: [blue] }))), 'run-row running tone-blue');
  assert.doesNotMatch(classOf(ui.threadMessages(threadOf('w/A1', { agents }))), /tone-/);
});

// docs/adr/2026-12-09-2046-a-runs-subagents-read-from-its-log.md
test("a run's row counts its subagents between its agent and its state, and takes the higher colour of itself and them", () => {
  const planner = { 'grill-1': { kind: 'grill', model: 'opus', started: at(4), done: at(8) } };
  const answered = [{ ts: at(9), who: 'claude', text: 'Read its passes.' }];
  const row = (agents, tally) => ui.threadMessages(threadOf('w/A1', { agents, lines: answered, subagents: { [at(4)]: tally } }));
  const done = row(planner, { count: 4, running: 0, failed: 0 });
  assert.match(textOf(rowOf(done)), /^Claude Opus grill · 4 subagents · finished · notes · \d+:\d\d [ap]m$/);
  assert.equal(classOf(done), 'run-row finished planner');
  assert.match(textOf(rowOf(row(planner, { count: 1, running: 0, failed: 0 }))), /^Claude Opus grill · 1 subagent · finished/);
  assert.doesNotMatch(textOf(rowOf(ui.threadMessages(threadOf('w/A1', { agents: planner, lines: answered })))), /subagent/, 'a run with none counts none');
  const childRuns = row(planner, { count: 4, running: 1, failed: 0 });
  assert.match(textOf(rowOf(childRuns)), /^Claude Opus grill · 4 subagents · working · notes/, 'a subagent still running after its run ended');
  assert.equal(classOf(childRuns), 'run-row finished tone-orange', 'orange over green');
  const live = row({ 'grill-1': { kind: 'grill', model: 'opus', started: at(4) } }, { count: 2, running: 1, failed: 0 });
  assert.equal(classOf(live), 'run-row running tone-orange', "orange over the planner's blue");
  const failed = row(planner, { count: 4, running: 1, failed: 1 });
  assert.match(textOf(rowOf(failed)), /^Claude Opus grill · 4 subagents · subagent failed · notes/);
  assert.equal(classOf(failed), 'run-row finished fault', 'red over orange');
});

// [Agents have a model setting, and every run a thinking level](../docs/adr/2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md)
test("a build's or a finished run's row says the model and thinking level it ran on, default included; another agent still working, or a run with no level kept, is named by its model", () => {
  const row = (run, tally = undefined) => textOf(rowOf(ui.threadMessages(threadOf('w/A1', { agents: { main: { started: at(4), done: at(8), ...run } }, lines: [{ ts: at(9), who: 'claude', text: 'Read it.' }], ...(tally && { subagents: { [at(4)]: tally } }) })))).replace(/ · \d+:\d\d [ap]m$/, '');
  assert.equal(row({ kind: 'claude', model: 'sonnet', label: 'Builder', effort: 'high' }), 'Builder · finished · Sonnet high · notes');
  assert.equal(row({ kind: 'claude', model: 'opus', label: 'Builder', effort: 'default' }), 'Builder · finished · Opus default · notes');
  assert.match(row({ kind: 'grill', model: 'opus', effort: 'max' }, { count: 4, running: 0, failed: 0 }), /^Grill[^·]* · 4 subagents · finished · Opus max · notes$/);
  assert.equal(row({ kind: 'reader', model: 'sonnet', effort: 'low', brief: { skill: 'tdd' } }), '/tdd · finished · Sonnet low · notes', 'a skill is named by its /name');
  assert.equal(row({ kind: 'grill', model: 'opus' }), 'Claude Opus grill · finished · notes');
  assert.match(row({ kind: 'grill', model: 'opus', effort: 'max', done: null }), /^Claude Opus grill · working/);
  assert.match(row({ kind: 'claude', model: 'opus', label: 'Builder', effort: 'high', done: null }), /^Builder · working \(\w+( \w+)?\) · Opus high/);
  assert.match(row({ kind: 'claude', model: 'opus', label: 'Builder', done: null }), /^Claude Opus agent · working/);
  const agents = { main: { kind: 'claude', model: 'opus', label: 'Builder', effort: 'high', started: at(4), done: at(8) }, lander: { kind: 'claude', model: 'sonnet', label: 'Lander', effort: 'low', started: at(10), done: at(12) } };
  const rows = ui.threadMessages(threadOf('w/A1', { agents, lines: [{ ts: at(13), who: 'claude', text: 'Landed.' }] }));
  assert.match(textOf(rowOf(rows)), /^Builder · finished · Opus high · notes/, "a build's row keeps the build's, whatever landed it");
  assert.doesNotMatch(textOf(rows), /Builder[^M]*Sonnet low/);
});

test("a run's Activity is one timeline: each step tagged Main or its subagent's S<n> in its state's colour, its starts and ends, and chips that narrow it to a lane", () => {
  const subagents = [
    { lane: 'toolu_a', description: 'State pass', state: 'done' },
    { lane: 'toolu_b', description: 'Phone <pass>', state: 'running' },
  ];
  const steps = [
    { at: at(5), tool: 'Agent', arg: 'State pass' },
    { at: at(5), lane: 'toolu_a', start: 'State pass' },
    { at: at(5), lane: 'toolu_b', start: 'Phone <pass>' },
    { at: at(6), lane: 'toolu_a', tool: 'Read', arg: '/a.md' },
    { at: at(6), lane: 'toolu_b', text: 'Looking at mods.' },
    { at: at(7), lane: 'toolu_a', end: 'done', tokens: 146748, tools: 48, ms: 433324, text: 'The report is at passA.md.' },
  ];
  const plainText = (html) => textOf(html).replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const dom = (html) => [...html.matchAll(/<div class="tl-row act-step ([^"]*)">(.*?)<\/div>/g)].map(([, cls, inner]) => [cls, plainText(inner)]);
  const all = ui.runActivity(steps, subagents);
  assert.deepEqual(dom(all.steps), [
    ['act-tool', 'Main Agent State pass'],
    ['act-sub', 'S1 started State pass'],
    ['act-sub', 'S2 started Phone <pass>'],
    ['act-tool', 'S1 Read /a.md'],
    ['act-text', 'S2 Looking at mods.'],
    ['act-sub', 'S1 done · 147k tokens · 48 tool uses · 7m13s'],
    ['act-text', 'The report is at passA.md.'],
  ]);
  assert.equal(all.count, 6);
  assert.match(all.steps, /<span class="chip act-lane tone-ready">S1<\/span>/, "a lane's tag takes its subagent's state's colour");
  assert.match(all.steps, /<span class="chip act-lane tone-notice">S2<\/span>/);
  assert.match(all.steps, /<span class="chip act-lane tone-quiet">Main<\/span>/);
  assert.deepEqual([...all.chips.matchAll(/data-lane="([^"]*)" aria-pressed="(\w+)">([^<]*)</g)].map((m) => [m[1], m[2], plainText(m[3])]),
    [['all', 'true', 'All'], ['main', 'false', 'Main'], ['toolu_a', 'false', 'S1 State pass'], ['toolu_b', 'false', 'S2 Phone <pass>']]);
  const one = ui.runActivity(steps, subagents, { lane: 'toolu_b' });
  assert.deepEqual(dom(one.steps).map(([, t]) => t), ['S2 started Phone <pass>', 'S2 Looking at mods.'], 'a chip narrows it to its lane');
  assert.match(one.chips, /data-lane="toolu_b" aria-pressed="true"/);
  assert.deepEqual(dom(ui.runActivity(steps, subagents, { lane: 'main' }).steps).map(([, t]) => t), ['Main Agent State pass']);
  const plain = ui.runActivity([{ at: at(5), text: 'Building.' }], []);
  assert.deepEqual([plain.chips, dom(plain.steps)], ['', [['act-text', 'Building.']]], 'a run with no subagents reads as before');
});

test("a builder that died with its record open reads failed in its line", () => {
  const agents = { main: { kind: 'claude', model: 'opus', started: at(4) } };
  const ended = { ts: at(8), who: 'claude', kind: 'hub', line: 'planner-ended', run: at(4), text: 'Builder ended after 4 m: its process ended without a result' };
  const html = ui.threadMessages(threadOf('w/A1', { agents, lines: [ended] }));
  assert.equal(html.match(/run-row/g).length, 1);
  assert.match(textOf(rowOf(html)), /^Claude Opus agent · failed · notes · \d/);
});

test('runsOf gives each run of a thread its lines and state, oldest first', () => {
  const agents = { 'research-1': research({ started: at(2), done: at(3), notes: 'w__A1-2.md' }), main: { kind: 'claude', model: 'opus', started: at(4) } };
  const runs = ui.runsOf(threadOf('w/A1', { agents, lines: [{ ts: at(5), who: 'claude', kind: 'status', text: 'Testing' }] }));
  assert.deepEqual(JSON.parse(JSON.stringify(runs.map((r) => [r.run, r.agent, r.state]))), [[at(2), 'Claude Opus research', 'finished'], [at(4), 'Claude Opus agent', 'running']]);
});

test('builder notes keeps the open run its notes log, named for the card and run, and refuses a run that is not open', async (t) => {
  withHome(t);
  write(homeAt('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'progress' }] });
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--agent', 'bench', '--kind', 'bench')).code, 0);
  const notes = homeAt('notes-draft.md');
  write(notes, '# Bench notes\n\n## Plan\n- Measure it\n');
  const result = await board('builder', 'notes', 'w/A1', '--site', 'orch', '--agent', 'bench', '--file', notes);
  assert.equal(result.code, 0, result.err);
  const record = read(homeAt('waves', 'w', 'agents', 'A1@bench.json'));
  assert.equal(record.notes, `w__A1-${Date.parse(record.started)}.md`);
  assert.equal(fs.readFileSync(site('orch', 'data', 'run-notes', record.notes), 'utf8'), '# Bench notes\n\n## Plan\n- Measure it\n');
  assert.equal((await readRun(site('orch'), 'w/A1', record.started)).notes, '# Bench notes\n\n## Plan\n- Measure it\n');
  const done = await board('builder', 'done', 'w/A1', '--agent', 'bench', '--next', 'Review');
  assert.equal(done.code, 0, done.err);
  assert.match((await board('builder', 'notes', 'w/A1', '--site', 'orch', '--agent', 'bench', '--file', notes)).err, /needs an open builder record/);
});

// docs/adr/2026-12-09-1154-a-runs-reader-shows-its-notes-and-its-activity.md
// A run's log as the board launches its agent: stream-json, one line per event, its launch time in its name.
const logName = (role, launched) => `${role}-A1-${launched.replace(/[:.]/g, '-')}.log`;
const assistant = (ts, content, parent = null) => JSON.stringify({ type: 'assistant', timestamp: ts, parent_tool_use_id: parent, message: { content } });
// A run's read without its steps' ids.
const plain = async (...args) => { const run = await readRun(...args); return run.activity ? { ...run, activity: run.activity.map(({ id, ...step }) => step) } : run; };
const writeLog = (name, lines) => write(homeAt('kickflip', 'logs', name), lines.join('\n') + '\n');
const records = (named) => { for (const [name, record] of Object.entries(named)) write(homeAt('waves', 'w', 'agents', name), record); };
const withHome = (t) => { const saved = process.env.HOME; process.env.HOME = home; t.after(() => { process.env.HOME = saved; }); };

test("readRun reads an open run's notes and its activity: each tool call with its main argument and each text, oldest first, leaving out thinking and results, each subagent's step tagged with its lane", async (t) => {
  withHome(t);
  write(homeAt('waves', 'w', 'wave.json'), wave());
  const log = logName('builder', at(3));
  records({ 'A1.json': { kind: 'claude', started: at(4), session: { id: 's', pid: 1, log, at: at(3) }, notes: 'w__A1-4.md' } });
  write(site('orch', 'data', 'run-notes', 'w__A1-4.md'), '# Notes\n');
  writeLog(log, [
    JSON.stringify({ type: 'system', subtype: 'init' }),
    assistant(at(5), [{ type: 'thinking', thinking: 'Hmm' }, { type: 'text', text: 'Reading the notes first.' }]),
    assistant(at(5), [{ type: 'tool_use', name: 'Read', input: { file_path: '/wt/board/runs.mjs', limit: 40 } }]),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'file text' }] } }),
    assistant(at(6), [{ type: 'tool_use', name: 'Grep', input: { pattern: 'readRun' } }], 'toolu_1'),
    'not json',
    assistant(at(6), [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test', description: 'Run the tests' } }]),
    assistant(at(7), [{ type: 'tool_use', name: 'mcp__kickflip__builder_progress', input: { key: 'w/A1', phase: 'building', text: 'Writing the tests' } }]),
    assistant(at(7), [{ type: 'tool_use', name: 'TodoWrite', input: { todos: [] } }]),
  ]);
  assert.deepEqual(await plain(site('orch'), 'w/A1', at(4)), {
    notes: '# Notes\n',
    activity: [
      { at: at(5), text: 'Reading the notes first.' },
      { at: at(5), tool: 'Read', arg: '/wt/board/runs.mjs' },
      { at: at(6), lane: 'toolu_1', tool: 'Grep', arg: 'readRun' },
      { at: at(6), tool: 'Bash', arg: 'npm test' },
      { at: at(7), tool: 'kickflip builder_progress', arg: 'Writing the tests' },
      { at: at(7), tool: 'TodoWrite', arg: '' },
    ],
    more: false,
    activityGone: false,
    subagents: [],
  });
  assert.equal(await readRun(site('orch'), 'w/A1', at(9)), null, 'no run started then');
});

// docs/adr/2026-12-09-2046-a-runs-subagents-read-from-its-log.md
test("readRun gives a run's subagents beside its activity, one with no end stopped once its run is done", async (t) => {
  withHome(t);
  write(homeAt('waves', 'w', 'wave.json'), wave());
  const log = logName('planner', at(3));
  const sys = (subtype, e) => JSON.stringify({ type: 'system', subtype, ...e });
  writeLog(log, [
    assistant(at(5), [{ type: 'tool_use', name: 'Agent', input: { description: 'State pass' } }]),
    sys('task_started', { task_id: 'a1', tool_use_id: 'toolu_a', description: 'State pass', task_type: 'local_agent', written_at: at(5) }),
    sys('task_started', { task_id: 'a2', tool_use_id: 'toolu_b', description: 'Phone pass', task_type: 'local_agent', written_at: at(5) }),
    assistant(at(6), [{ type: 'tool_use', name: 'Read', input: { file_path: '/a.md' } }], 'toolu_a'),
    sys('task_notification', { task_id: 'a1', tool_use_id: 'toolu_a', status: 'completed', usage: { total_tokens: 5000, tool_uses: 1, duration_ms: 60000 }, written_at: at(7) }),
  ]);
  records({ 'A1@grill.json': { kind: 'grill', started: at(4), session: { log } } });
  const live = await readRun(site('orch'), 'w/A1', at(4));
  assert.deepEqual(live.subagents.map((s) => [s.lane, s.description, s.state]), [['toolu_a', 'State pass', 'done'], ['toolu_b', 'Phone pass', 'running']]);
  assert.deepEqual(live.activity.map((s) => s.lane ?? 'main'), ['main', 'toolu_a', 'toolu_b', 'toolu_a', 'toolu_a']);
  records({ 'A1@grill.json': { kind: 'grill', started: at(4), done: at(8), session: { log } } });
  assert.deepEqual((await readRun(site('orch'), 'w/A1', at(4))).subagents.map((s) => s.state), ['done', 'stopped']);
});

test("subagentCounts tallies each Claude run's subagents by card and run start: how many, how many run and since when, and how many failed", () => {
  const sys = (subtype, e) => JSON.stringify({ type: 'system', subtype, ...e });
  const start = (id, description) => sys('task_started', { task_id: `t-${id}`, tool_use_id: id, description, task_type: 'local_agent', written_at: at(5) });
  const end = (id, status) => sys('task_notification', { task_id: `t-${id}`, tool_use_id: id, status, usage: { total_tokens: 1, tool_uses: 1, duration_ms: 1 }, written_at: at(6) });
  const planner = logName('planner', at(1));
  const builder = logName('builder', at(3));
  const plain = logName('builder', at(7));
  writeLog(planner, [start('a', 'State pass'), start('b', 'Phone pass'), start('c', 'Release pass'), end('a', 'completed'), end('c', 'failed')]);
  writeLog(builder, [start('d', 'Tests'), start('e', 'Docs'), end('e', 'completed')]);
  writeLog(plain, [assistant(at(8), [{ type: 'text', text: 'No subagents.' }])]);
  const agents = { A1: {
    'grill-1': { kind: 'grill', started: at(2), session: { log: planner } },
    [`past-${Date.parse(at(4))}`]: { kind: 'claude', started: at(4), done: at(6), session: { log: builder } },
    main: { kind: 'claude', started: at(8), session: { log: plain } },
  } };
  assert.deepEqual(JSON.parse(JSON.stringify(subagentCounts([{ slug: 'w', agents }], home))), { 'w/A1': {
    [at(2)]: { count: 3, running: 1, failed: 1, since: at(5) },
    [at(4)]: { count: 2, running: 0, failed: 0, since: null },
  } }, "a done run's unended subagent stopped with it, and a run with none is left out");
});

test('readRun keeps the latest steps of a long log, read from its end', async (t) => {
  withHome(t);
  write(homeAt('waves', 'w', 'wave.json'), wave());
  const log = logName('builder', at(3));
  records({ 'A1.json': { kind: 'claude', started: at(4), session: { id: 's', pid: 1, log, at: at(3) } } });
  const pad = 'x'.repeat(4000);
  // One line longer than a chunk of the read.
  writeLog(log, Array.from({ length: 300 }, (_, n) => assistant(at(5), [{ type: 'text', text: `step ${n}` }, { type: 'thinking', thinking: n === 150 ? pad.repeat(80) : pad }])));
  const run = await readRun(site('orch'), 'w/A1', at(4), { steps: 3 });
  assert.deepEqual(run.activity.map((s) => s.text), ['step 297', 'step 298', 'step 299']);
  assert.equal(run.notes, null, 'no notes log yet');
  assert.equal((await readRun(site('orch'), 'w/A1', at(4))).activity.length, 200, 'the latest 200 by default');
  assert.deepEqual((await readRun(site('orch'), 'w/A1', at(4), { steps: 1000 })).activity.map((s) => s.text), Array.from({ length: 300 }, (_, n) => `step ${n}`), 'no line is lost across the chunks');
});

test('a run of 1,000 steps reads to its first, 200 at a time, and the page polls its latest 200', async (t) => {
  withHome(t);
  write(homeAt('waves', 'w', 'wave.json'), wave());
  const log = logName('builder', at(3));
  records({ 'A1.json': { kind: 'claude', started: at(4), session: { id: 's', pid: 1, log, at: at(3) } } });
  writeLog(log, Array.from({ length: 1000 }, (_, n) => assistant(at(5), [{ type: 'text', text: `step ${n} ${'x'.repeat(600)}` }])));
  const run = await readRun(site('orch'), 'w/A1', at(4));
  assert.deepEqual([run.activity.length, run.more], [200, true]);
  let { activity, more } = run;
  for (let pages = 0; more && pages < 10; pages++) {
    const page = await readRun(site('orch'), 'w/A1', at(4), { before: activity[0].id });
    assert.deepEqual(Object.keys(page), ['activity', 'more'], 'an earlier read is its steps alone');
    assert.ok(page.activity.length <= 200);
    activity = [...page.activity, ...activity];
    more = page.more;
  }
  assert.equal(more, false);
  assert.deepEqual(activity.map((s) => Number(s.text.split(' ')[1])), Array.from({ length: 1000 }, (_, n) => n));
  await assert.rejects(readRun(site('orch'), 'w/A1', at(4), { before: 'nonsense' }), /No such step/);
});

// docs/adr/2026-12-09-1844-one-run-log-module-reads-every-agents-log.md
test("readRun reads a Codex build's plain-text log as its lines, and a Claude log whose head isn't stream-json as Claude's", async (t) => {
  withHome(t);
  write(homeAt('waves', 'w', 'wave.json'), wave());
  const codex = logName('builder', at(3));
  const claude = logName('builder', at(6));
  records({
    [`A1@past-${Date.parse(at(4))}.json`]: { kind: 'codex', started: at(4), done: at(5), session: { id: 'x', log: codex } },
    'A1.json': { kind: 'claude', started: at(7), session: { id: 's', pid: 1, log: claude, at: at(6) } },
  });
  writeLog(codex, ['OpenAI Codex v0.50.0', 'session id: x', '', 'exec npm test']);
  writeLog(claude, ['a warning on stderr', assistant(at(8), [{ type: 'text', text: 'Building.' }])]);
  assert.deepEqual((await plain(site('orch'), 'w/A1', at(4), { steps: 2 })).activity, [{ at: null, text: 'session id: x' }, { at: null, text: 'exec npm test' }]);
  assert.deepEqual((await plain(site('orch'), 'w/A1', at(7))).activity, [{ at: at(8), text: 'Building.' }]);
});

test("readRun reads a past run's own log, refuses a log launched after its run was done, and says when its log has expired", async (t) => {
  withHome(t);
  write(homeAt('waves', 'w', 'wave.json'), wave());
  const own = logName('planner', at(1));
  const next = logName('builder', at(9));
  records({
    [`A1@past-${Date.parse(at(2))}.json`]: { label: 'Grill', kind: 'grill', started: at(2), done: at(3), session: { log: own }, notes: 'w__A1-2.md' },
    [`A1@past-${Date.parse(at(4))}.json`]: { label: 'Grill', kind: 'grill', started: at(4), done: at(5), session: { log: next } },
    'A1@research.json': { kind: 'research', started: at(6), done: at(7) },
    'A1.json': { kind: 'claude', started: at(10), session: { id: 's', pid: 1, log: next, at: at(9) } },
  });
  write(site('orch', 'data', 'run-notes', 'w__A1-2.md'), '# Grill\n');
  writeLog(next, [assistant(at(10), [{ type: 'text', text: 'Building.' }])]);
  assert.deepEqual(await readRun(site('orch'), 'w/A1', at(2)), { notes: '# Grill\n', activity: null, activityGone: true }, 'its own log, expired');
  assert.deepEqual(await readRun(site('orch'), 'w/A1', at(4)), { notes: null, activity: null, activityGone: false }, "the next run's log is not its own");
  assert.deepEqual(await readRun(site('orch'), 'w/A1', at(6)), { notes: null, activity: null, activityGone: false }, 'a run the board did not launch keeps no log');
  assert.deepEqual((await plain(site('orch'), 'w/A1', at(10))).activity, [{ at: at(10),text: 'Building.' }]);
});

test("a build's row reads the activity of the lander that lands it after its own, as the lander keeps no notes", async (t) => {
  withHome(t);
  write(homeAt('waves', 'w', 'wave.json'), wave());
  const build = logName('builder', at(1));
  const lander = logName('lander', at(5));
  records({
    // A past record from before each run kept its own log names the lander's, launched after it was done.
    [`A1@past-${Date.parse(at(2))}.json`]: { kind: 'claude', started: at(2), done: at(4), session: { log: lander } },
    'A1.json': { label: 'Lander', kind: 'claude', started: at(6), session: { id: 's', pid: 1, log: lander, at: at(5) } },
  });
  writeLog(build, [assistant(at(3), [{ type: 'text', text: 'Built.' }])]);
  writeLog(lander, [assistant(at(7), [{ type: 'tool_use', name: 'Bash', input: { command: 'git rebase main' } }])]);
  assert.deepEqual((await plain(site('orch'), 'w/A1', at(2))).activity, [{ at: at(7), tool: 'Bash', arg: 'git rebase main' }]);
  records({ [`A1@past-${Date.parse(at(2))}.json`]: { kind: 'claude', started: at(2), done: at(4), session: { log: build } } });
  assert.deepEqual((await plain(site('orch'), 'w/A1', at(2))).activity, [{ at: at(3), text: 'Built.' }, { at: at(7), tool: 'Bash', arg: 'git rebase main' }]);
  // The steps before the lander's first are the build's own.
  const newest = await readRun(site('orch'), 'w/A1', at(2), { steps: 1 });
  assert.equal(newest.more, true);
  const earlier = await readRun(site('orch'), 'w/A1', at(2), { before: newest.activity[0].id });
  assert.deepEqual([earlier.activity.map((s) => s.text), earlier.more], [['Built.'], false]);
});

test('every agent brief but the lander and the rebase run keeps a notes log with builder notes', () => {
  const card = { route: 'r', tools: false, key: 'r/T-1', ref: 'T-1', title: 'feat: one', notes: '/n.md', thread: '/t.jsonl', repo: '/repo', worktree: '/wt', base: 'main', agent: 'a1', brief: { heading: 'Brief for round 1', text: 'Look at it' }, text: '' };
  const briefs = {
    builder: builderBrief(card), grill: plannerBrief({ ...card, kind: 'grill' }), 'page reader': readerBrief({ ...card, brief: { ...card.brief, report: 'page' } }),
    reader: readerBrief(card), helper: helperBrief({ ...card, task: 'Measure', writes: false, cwd: '/repo' }),
  };
  for (const [kind, brief] of Object.entries(briefs)) assert.match(brief, /builder notes r\/T-1 (--agent a1 )?--file <notes\.md>/, kind);
  assert.match(briefs.reader,/builder notes r\/T-1 --agent a1 --file/);
  // [A run's temp folder and a task's worktree go where they end](../docs/adr/2026-12-31-0240-a-runs-temp-folder-and-a-tasks-worktree-go-where-they-end.md)
  for (const [kind, brief] of Object.entries(briefs)) {
    assert.match(brief, /under \$TMPDIR, this run's temp folder, which the board removes as the run ends: every file you make outside the repo goes there\./, kind);
    // Only a path from the root: the brief names files by their full path, and this checkout may be under a folder named tmp.
    assert.doesNotMatch(brief, /(?<![\w.~/-])\/tmp\b/, kind);
  }
});
