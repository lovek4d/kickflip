// docs/adr/2026-12-23-0100-research-and-review-are-one-reader-agent.md: the orchestrator's brief has a reader answer a
// question or find faults; it writes one markdown report, moves nothing, and is the task's own work only on a task filed for one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { buildBoard, footerOf, PHASES, threadOf } from './domain.mjs';
import { briefsDue } from './briefs-due.mjs';
import { READER, plans, runsBeside } from './agent-kinds.mjs';
import { readerBrief, VISUAL_SHELL } from './agent-briefs.mjs';
import { stampEnv } from './actor.mjs';
import { ROLES } from './mcp-tools.mjs';
import { MIGRATIONS } from './migrations.mjs';
import { readRun } from './run-read.mjs';
import { closeGonePlanners, startBeside, startPlanner, stopPlanner } from './planner-runs.mjs';
import { setAgentModel } from '../shared/hub-settings.mjs';
import { fileAsk } from './asks.mjs';
import { fixedDate } from '../shared/fixed-clock.mjs';
import { board, boardWith, home, site, read, write, lines } from './board-fixture.mjs';

const at = (m) => `2026-12-20T10:${String(m).padStart(2, '0')}:00.000Z`;
const audit = (...p) => site('audit', ...p);
const itemsFile = () => audit('data', 'items.json');
const a1 = () => read(itemsFile()).items.find((i) => i.id === 'A1');
const put = (fields) => { const file = read(itemsFile()); write(itemsFile(), { ...file, items: file.items.map((i) => (i.id === 'A1' ? { ...i, title: 'feat(board): one', ...fields } : i)) }); };
const thread = (id = 'A1') => { const file = audit('data', 'threads', `audit__${id}.jsonl`); return fs.existsSync(file) ? lines(file) : []; };
const draft = (words, name = 'draft.md') => { const file = path.join(home, name); fs.writeFileSync(file, words); return file; };
const skills = (...names) => write(audit('data', 'skills.json'), { skills: names });
const brief = (...flags) => board('item', 'brief', 'audit/A1', '--kind', 'reader', '--file', draft('Is the lock held?'), ...flags, '--site', 'audit');
const as = (agent) => stampEnv('reading', { key: 'audit/A1', agent, label: 'Reader' });
const report = (agent, words) => boardWith(['report', 'post', 'audit/A1', '--file', draft(words, 'report.md'), '--site', 'audit'], as(agent));
const done = (agent) => board('builder', 'done', 'audit/A1', ...(agent === 'main' ? [] : ['--agent', agent]), '--site', 'audit');
const useHome = () => { process.env.HOME = home; };

test("a reader is a planner kind, the task's work only on a Todo task filed for one: the lane and its oldest reader's brief decide", () => {
  assert.equal(plans({ kind: READER }), true);
  assert.deepEqual([...PHASES.todo], ['new', 'triaging', 'backlog', 'discussing', 'staging', 'ready']);
  const own = { kind: READER, at: at(1), own: true };
  const more = { kind: READER, at: at(2) };
  const beside = (lane, briefs, kind = READER) => runsBeside(kind, { lane, briefs });
  assert.deepEqual([beside('todo', [own]), beside('todo', [own, more]), beside('todo', [more]), beside('todo'), beside('progress', [own]), beside('review')], [false, false, true, true, true, true]);
  assert.equal(beside('todo', undefined, 'grill'), false, "any other planner is a Todo task's work");
});

// [Agents have a model setting, and every run a thinking level](../docs/adr/2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md)
test("any kind's brief may name its model, which the agent runs on while Hub settings' Agents is Auto; a fixed one wins", async () => {
  useHome();
  for (const [setting, ran] of [['auto', 'opus'], ['sonnet', 'sonnet']]) {
    await setAgentModel(setting);
    for (const kind of ['grill', 'prototype', 'reader']) {
      put({ lane: 'progress', phase: 'building', briefs: undefined });
      const wrote = await board('item', 'brief', 'audit/A1', '--kind', kind, '--file', draft('Cover it.'), '--model', 'opus', '--site', 'audit');
      assert.deepEqual([wrote.code, wrote.err], [0, '']);
      const { agent, model } = await startBeside(audit(), 'audit/A1', kind);
      assert.equal(model, ran, `${kind} on ${setting}`);
      await stopPlanner(audit(), 'audit/A1', { agent });
    }
  }
  await setAgentModel('auto');
});

test('a reader brief keeps its model and skills; a skill this board lacks, another model and a reader\'s flag on another kind are refused, writing nothing', async () => {
  useHome();
  put({ lane: 'todo', phase: 'discussing' });
  skills('code-review', 'codebase-design');
  assert.match((await brief('--skills', 'code-review,nope')).err, /no skill nope on this board/);
  assert.match((await brief('--model', 'haiku')).err, /--model takes sonnet or opus/);
  const grill = await board('item', 'brief', 'audit/A1', '--kind', 'grill', '--file', draft('Ask.'), '--format', 'page', '--site', 'audit');
  assert.match(grill.err, /--format and --skills go with --kind reader/);
  assert.match((await board('item', 'brief', 'audit/A1', '--kind', 'research', '--file', draft('Look.'), '--site', 'audit')).err, /--kind grill, prototype or reader/);
  assert.match((await brief('--format', 'pdf')).err, /--format takes markdown or page/);
  assert.equal(a1().briefs, undefined);

  const r = await brief('--skills', 'code-review, codebase-design', '--model', 'sonnet');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.match(r.out, /the board launches its reader from it/);
  const { heading, text, model, skills: named } = a1().briefs[0].brief;
  assert.deepEqual([heading, text, model, named], ['Brief for reader round 1', 'Is the lock held?', 'sonnet', ['code-review', 'codebase-design']]);
  const started = await startBeside(audit(), 'audit/A1', READER);
  assert.equal(started.model, 'sonnet');
  assert.equal(read(audit('data', 'agents', `A1@${started.agent}.json`)).model, 'sonnet');
});

test('a reader on a Todo task, on a build and on a task in review runs beside it and moves nothing', async () => {
  useHome();
  skills('code-review');
  for (const [lane, phase] of [['todo', 'discussing'], ['progress', 'reading'], ['review', 'draft']]) {
    put({ lane, phase, next: lane === 'todo' ? undefined : 'Look at it' });
    assert.equal((await brief()).code, 0, lane);
    const started = await startBeside(audit(), 'audit/A1', READER);
    assert.match(started.agent, /^reader-\d+$/, lane);
    assert.equal(started.model, 'sonnet', 'Sonnet when the brief names none');
    assert.equal((await board('builder', 'start', 'audit/A1', '--kind', 'reader', '--agent', started.agent, '--site', 'audit')).code, 0, lane);
    assert.equal((await report(started.agent, '# It holds\n')).code, 0, lane);
    const ended = await done(started.agent);
    assert.deepEqual([ended.code, ended.err], [0, ''], lane);
    assert.deepEqual([a1().lane, a1().phase, a1().briefs], [lane, phase, undefined], lane);
  }
  assert.equal(thread().some((l) => l.line === 'planner-unasked'), false);
});

test('on a task filed for a reader it is its work: its report leaves the task discussing, and with none it waits on the orchestrator', async () => {
  useHome();
  put({ lane: 'todo', phase: 'discussing', briefs: [{ kind: 'reader', at: at(1), tap: true, own: true }] });
  assert.equal((await brief()).code, 0);
  assert.deepEqual(a1().briefs.map((b) => [b.kind, Boolean(b.brief), b.own]), [['reader', true, true]]);
  assert.equal((await startPlanner(audit(), 'audit/A1', READER)).kind, 'reader');
  const bare = await done('main');
  assert.match(bare.out, /Its reader ended without posting its report, so it waits on the orchestrator/);
  assert.deepEqual([a1().phase, a1().briefs], ['discussing', undefined]);

  assert.equal((await board('builder', 'start', 'audit/A1', '--kind', 'reader', '--site', 'audit')).code, 0);
  assert.equal((await report('main', '# 80 ms\n')).code, 0);
  assert.equal((await done('main')).code, 0);
  assert.equal(a1().phase, 'discussing');
  assert.equal(thread().filter((l) => l.line === 'planner-unasked').length, 1, 'a posted report leaves no fault');
});

test('report post keeps the markdown with the run and writes one line that opens it; an agent the orchestrator briefed posts one, on its own task', async () => {
  useHome();
  put({ lane: 'progress', next: 'x' });
  write(audit('data', 'agents', 'A1@reader-1.json'), { kind: 'reader', model: 'sonnet', label: 'Builder', beside: true, started: at(1) });
  const words = '# The lock is dropped\n\n1. **High** `board/a.mjs:12`: two lands interleave.\n';
  const r = await report('reader-1', words);
  assert.deepEqual([r.code, r.err], [0, '']);
  const [line, ...rest] = thread();
  assert.deepEqual(rest, []);
  assert.deepEqual([line.who, line.kind, line.text, line.run], ['Reader', 'report', "Claude Sonnet reader's report", at(1)]);
  assert.equal(line.link, `notes.html?run=${encodeURIComponent(at(1))}&report=1`);
  assert.equal((await readRun(audit(), 'audit/A1', at(1))).report, words);
  // A report sent again replaces the first, under the one line.
  assert.equal((await report('reader-1', '# Better\n')).code, 0);
  assert.equal(thread().length, 1);
  assert.equal((await readRun(audit(), 'audit/A1', at(1))).report, '# Better\n');

  const own = /report post is an agent's own report/;
  assert.match((await board('report', 'post', 'audit/A1', '--file', draft('Mine.'), '--site', 'audit')).err, own);
  write(audit('data', 'agents', 'A1@fix.json'), { kind: 'helper', label: 'fix', started: at(2) });
  assert.match((await report('fix', 'Mine.')).err, own);
  write(audit('data', 'agents', 'A1@grill-1.json'), { kind: 'grill', model: 'sonnet', beside: true, started: at(2) });
  assert.equal((await report('grill-1', 'The code settles it.')).code, 0);
  assert.deepEqual(thread().slice(1).map((l) => [l.who, l.kind, l.text]), [['Grill planner', 'report', "Claude Sonnet grill's report"]]);
  assert.match((await report('reader-1', '  \n')).err, /empty/);
  assert.match((await report('reader-1', 'See /tmp/out.md')).err, /names a path the owner can't open/);
});

test('an ask for a reader is filed discussing, the read its own work with its words as the brief, and one still queued under an old name is too', async () => {
  useHome();
  for (const [n, request] of ['reader', 'research', 'reviewer'].entries()) {
    const ask = { id: `a${n}`, ts: at(1), kind: 'ask', data: { text: 'How slow is the CLI?', request, asked: { by: 'session' } } };
    fs.appendFileSync(audit('data', 'events.jsonl'), `${JSON.stringify(ask)}\n`);
    const key = await fileAsk(audit(), ask.id);
    const filed = read(itemsFile()).items.find((i) => `audit/${i.id}` === key);
    assert.deepEqual([filed.phase, filed.briefs.map((b) => [b.kind, b.own, b.brief.text])], ['discussing', [['reader', true, 'How slow is the CLI?']]], request);
  }
});

const built = (item, agents, threads = {}) => buildBoard({ fromWaves: false, events: [], owner: {}, prs: {}, threads, now: Date.parse(at(30)),
  files: [{ slug: 'w', agents: agents ? { A1: agents } : {}, itemFile: { internal: true, items: [{ id: 'A1', title: 'feat: one', lane: 'progress', ...item }] } }] }).items[0];
const READING = { kind: 'reader', model: 'opus', started: at(20), beside: true };

test("a running reader leaves the task's status line to its work and shows as a row of its own; on a task filed for one it is the status line", () => {
  const both = built({}, { main: { kind: 'claude', model: 'opus', started: at(4) }, 'reader-1': READING });
  assert.deepEqual([both.beside, both.builder.planner, both.planning], [[{ since: at(20), words: 'reading…' }], false, null]);
  assert.deepEqual(built({}, { 'reader-1': { ...READING, done: at(25) } }).beside, []);
  const own = built({ lane: 'todo', phase: 'discussing' }, { main: { ...READING, beside: undefined } });
  assert.deepEqual([own.beside, own.phase, own.builder.words], [[], 'discussing', 'reading…']);
});

test('once a reader says what it is doing, its row and its own line read its word and that, with no ellipsis', () => {
  const said = { ts: at(22), who: 'claude', kind: 'status', run: at(20), planner: true, phase: 'reading', text: 'Reading: Setting up a simulated iPhone' };
  const words = 'Reading · Setting up a simulated iPhone';
  assert.deepEqual(built({}, { 'reader-1': READING }, { 'w/A1': [said] }).beside, [{ since: at(20), words }]);
  assert.equal(built({ lane: 'todo', phase: 'discussing' }, { main: { ...READING, beside: undefined } }, { 'w/A1': [said] }).builder.words, words);
});

test('a brief owed waits on the orchestrator in any open lane, and is the status line only on a task filed for a reader', () => {
  const owed = { briefs: [{ kind: 'reader', at: at(5) }] };
  const review = built({ lane: 'review', ...owed });
  assert.match(review.waits.find((w) => w.kind === 'brief').next, /item_brief w\/A1 --kind reader --file <draft\.md>.*what the report should cover/);
  const briefing = { since: at(5), words: 'briefing reader…', briefing: true };
  assert.deepEqual([review.planning, review.beside], [null, [briefing]], 'beside the work, a row of its own');
  assert.equal(built({ phase: 'reading', ...owed }).planning, null, "a build's reading step is no planned read");
  const todo = built({ lane: 'todo', phase: 'discussing', briefs: [{ ...owed.briefs[0], own: true }] });
  assert.deepEqual([todo.planning, todo.beside], [briefing, []]);
  const asked = built({ lane: 'todo', phase: 'discussing', ...owed });
  assert.deepEqual([asked.planning, asked.beside], [null, [briefing]], 'one asked for on a task under discussion is beside it');
});

test("a finished reader waits on the orchestrator to read the report, by its file, and act on it", () => {
  const next = (more) => built({ next: 'x' }, { 'reader-1': { ...READING, done: at(25), ...more } }).waits.find((w) => w.kind === 'run').next;
  assert.match(next({ report: 'w__A1-1.report.md' }), /data\/run-notes\/w__A1-1\.report\.md.*fold what matters into the notes.*fix or file.*ask/);
  assert.match(next({}), /ended without its report: read its log/);
  // A page a skill of its brief made stands for the report (docs/adr/2026-12-31-1512-a-skill-that-makes-a-page-hands-it-back-as-a-visual.md);
  // one drawn beside a report leaves the report to read.
  const drawn = (more) => built({ next: 'x' }, { 'reader-1': { ...READING, done: at(25), ...more } },
    { 'w/A1': [{ ts: at(23), who: 'claude', kind: 'visual', text: 'The seams', link: 'visuals/A1/the-seams.html', actor: { role: 'reading', run: { key: 'w/A1', agent: 'reader-1', label: 'Reader' } } }] }).waits.find((w) => w.kind === 'run').next;
  assert.match(drawn({}), /^Look at the page the .* placed in the thread, public\/visuals\/A1\/the-seams\.html: /);
  assert.match(drawn({ report: 'w__A1-1.report.md' }), /^Read the .*'s report, data\/run-notes\/w__A1-1\.report\.md/);
});

test('briefsDue launches one reader at a time beside other work, and on a task filed for one once nothing else works there', () => {
  const written = { kind: 'reader', at: at(1), brief: { heading: 'h', text: 't', at: at(2) } };
  const card = (key, more) => ({ key, kind: 'work', lane: 'progress', agents: [], briefs: [written], ...more });
  const own = { lane: 'todo', storedPhase: 'discussing', briefs: [{ ...written, own: true }] };
  const running = (kind, more) => ({ kind, started: at(3), done: null, ...more });
  assert.deepEqual(briefsDue([
    card('w/build', { agents: [running('claude'), running('grill', { beside: true })] }),
    card('w/busy', { agents: [running('reader', { beside: true })] }),
    card('w/talk', { lane: 'todo', storedPhase: 'discussing', agents: [running('grill')] }),
    card('w/read', own),
    card('w/read-busy', { ...own, agents: [running('grill')] }),
    card('w/ready', { lane: 'todo', storedPhase: 'ready' }),
  ]).map((d) => d.key), ['w/build', 'w/talk', 'w/read']);
});

test("the reader's brief opens with the orchestrator's job, names its skills, gives the diff while the worktree is there, and asks for one report", () => {
  const card = { route: 'shop', tools: false, key: 'w/A1', ref: '#7', title: 'Go', notes: '/n/A1.md', repo: '/r/shop', base: 'main', agent: 'reader-1', worktree: null, text: '', brief: { heading: 'Brief for reader round 1', text: 'Attack the land path.', skills: ['code-review'] } };
  const b = 'kickflip board --site shop';
  const own = readerBrief({ ...card, worktree: '/wt/A1' });
  assert.match(own, /^You are the headless reader for task #7/);
  assert.ok(own.indexOf('Attack the land path.') < own.indexOf('1. Run'));
  for (const want of [`${b} builder start w/A1 --kind reader --agent reader-1`, 'git -C /wt/A1 diff main', `${b} report post w/A1 --file`, `${b} builder done w/A1 --agent reader-1`, `${b} item thread w/A1`, 'Skill tool', '`code-review`', VISUAL_SHELL]) assert.ok(own.includes(want), want);
  assert.match(own, /never commit/);
  assert.match(own, /Ask no questions/);
  assert.doesNotMatch(own, /question add|item notes|reviewer post|answer post|past Todo/);
  const plain = readerBrief({ ...card, agent: 'main', worktree: null, brief: { heading: 'h', text: 'How slow?' } });
  assert.doesNotMatch(plain, /Skill tool|git -C|--agent|HTML page of its own/);
  assert.match(own, /makes an HTML page of its own, place that page with `[^`]*visual add w\/A1[^`]*` in place of step 5's report/);
  assert.throws(() => readerBrief({ ...card, brief: null }), /no orchestrator's brief/);
  assert.ok(ROLES.reading.includes('report_post'));
  assert.deepEqual(ROLES.reader, ['item_thread', 'waits'], "an attached session's role, which reads alone, is another thing");
});

test("the migration moves each task in Researching to Reading with its briefs and queued launches, and an agent running then still ends its task's read", async () => {
  useHome();
  const owed = { kind: 'research', at: at(1) };
  put({ lane: 'todo', phase: 'researching', briefs: [owed, { kind: 'reviewer', at: at(2) }], triaged: { at: at(1), phase: 'researching' } });
  const file = read(itemsFile());
  write(itemsFile(), { ...file, items: [...file.items, { id: 'P9', title: 'feat: two', lane: 'progress', phase: 'reading', todo_phase: 'researching' }] });
  write(audit('data', 'queued-planners.json'), { 'audit/A1#research': { kind: 'research', kept: owed }, 'audit/A1#grill': { kind: 'grill' } });
  const running = { kind: 'research', model: 'opus', started: at(3), brief: owed, session: { id: 's', pid: 4242, log: 'x.log', at: at(3) } };
  write(audit('data', 'agents', 'A1.json'), running);
  const migrate = () => MIGRATIONS.find((m) => m.id === 'reader').run({ site: audit() });
  assert.deepEqual(await migrate(), ['items.json: A1, P9 to the reader', 'queued-planners.json: 1 launch to the reader']);
  assert.deepEqual([a1().phase, a1().triaged.phase, a1().briefs.map((b) => b.kind)], ['reading', 'reading',['reader', 'reader']]);
  const p9 = read(itemsFile()).items.find((i) => i.id === 'P9');
  assert.deepEqual([p9.phase, p9.todo_phase], ['reading', 'reading']);
  assert.deepEqual(read(audit('data', 'queued-planners.json')), { 'audit/A1#reader': { kind: 'reader', kept: { ...owed, kind: 'reader' } }, 'audit/A1#grill': { kind: 'grill' } });
  assert.deepEqual(read(audit('data', 'agents', 'A1.json')), running, "a running agent's record is its own");
  assert.deepEqual(await migrate(), []);

  await MIGRATIONS.find((m) => m.id === 'agent-phases').run({ site: audit() });
  assert.deepEqual([a1().phase, a1().briefs.map((b) => b.own)], ['discussing', [true, true]]);
  const posted = await boardWith(['answer', 'post', 'audit/A1', '--text', 'It takes 80 ms.', '--site', 'audit'], stampEnv('planner', { key: 'audit/A1', agent: 'main', label: 'Research planner' }));
  assert.equal(posted.code, 0, posted.err);
  assert.deepEqual(await closeGonePlanners(audit(), { alive: () => false, failure: () => null }), [{ key: 'audit/A1', kind: 'research', failed: null }]);
  assert.equal(a1().phase, 'discussing');
});

// The page's helpers, in a sandbox as ui.test.mjs loads them.
const context = vm.createContext({ Date: fixedDate(() => Date.parse(at(30))), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const textOf = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test("the thread draws the run's row under its model and its report, which is unread as a message is and answers nobody", () => {
  const line = { ts: at(24), who: 'Reader', kind: 'report', run: at(20), text: "Claude Opus reader's report", link: `notes.html?run=${encodeURIComponent(at(20))}&report=1` };
  const agents = { 'reader-1': { ...READING, done: at(25), report: 'x.report.md' } };
  const msgs = threadOf('w/A1', { agents, lines: [line] });
  const html = ui.threadMessages(msgs);
  assert.match(textOf(html), /Claude Opus reader · waiting/);
  assert.match(html, /class="msg status-line link report"/);
  assert.match(html, /<a href="notes\.html\?run=[^"]+&amp;report=1">Claude Opus reader&#39;s report →<\/a>|<a href="notes\.html\?run=[^"]+&amp;report=1">Claude Opus reader's report →<\/a>/);
  assert.deepEqual(built({ next: 'x' }, agents, { 'w/A1': [line] }).othersAt, [line.ts]);
  assert.deepEqual([...ui.unreadStamps(msgs, at(22))], [line.ts]);
  // With its text it is that agent's message too, which the page shows in the line's place where it fits (report-limit.test.mjs).
  const whole = ui.threadMessages(threadOf('w/A1', { agents, lines: [line], reports: { [at(20)]: 'It **holds**.' } }));
  assert.match(textOf(whole), /Claude Opus reader It holds \./);
  assert.match(whole, /class="msg status-line link report"/);
  assert.equal(msgs.find((m) => m.finished).waiting, true);
});

test('the card shows a reader running beside its work as a row under its status line', () => {
  const it = { key: 'w/A1', kind: 'work', lane: 'progress', title: 'feat: one', ref: 'A1', agents: [], blockedBy: [], beside: [{ since: at(28), words: 'reading…' }], next: 'Land it' };
  assert.match(ui.workLines({ footer: footerOf(it), ...it }), /<div class="line3 sub agent planner">[^]*reading… \(2m\)/);
});
