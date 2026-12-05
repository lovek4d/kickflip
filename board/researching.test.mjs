// docs/adr/2026-12-05-0236-research-is-a-todo-phase-its-planner-reports-in.md: research runs on the Todo card, in its
// researching phase, by a research planner the board launches from its brief; its report goes back to discussing, and no
// research gets a builder, a commit or a land.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildBoard, briefsDue, PHASES, PLANNER_WORD, slashAsk } from './domain.mjs';
import { researchBrief } from './headless.mjs';
import { board, home, site, read, lines } from './board-fixture.mjs';

const audit = (...p) => site('audit', ...p);
const auditEvents = (...events) => fs.appendFileSync(audit('data', 'events.jsonl'), events.map((e) => JSON.stringify(e) + '\n').join(''));
const t1 = () => read(audit('data', 'items.json')).items.find((i) => i.id === 'T-1');
const thread = () => (fs.existsSync(audit('data', 'threads', 'audit__T-1.jsonl')) ? lines(audit('data', 'threads', 'audit__T-1.jsonl')) : []);
const notes = () => fs.readFileSync(path.join(audit('data'), t1().plan), 'utf8');
async function store() {
  process.env.HOME = home;
  return import('./store.mjs');
}
const ask = (text) => ({ id: 'a1', ts: '2026-12-04T10:00:00Z', kind: 'ask', data: { text } });

test('researching is a Todo phase after prototyping, and its planner reads researching', () => {
  assert.deepEqual([...PHASES.todo], ['new', 'discussing', 'grilling', 'prototyping', 'researching', 'staging', 'ready']);
  assert.equal(PLANNER_WORD.research, 'researching');
});

test('an ask whose words start with /research is a research ask, its question the rest; any other is not', () => {
  assert.deepEqual(slashAsk('/research How slow is the CLI?\nAgainst an MCP server.'), { command: 'research', rest: 'How slow is the CLI?\nAgainst an MCP server.' });
  assert.deepEqual(slashAsk('  /research   Why?'), { command: 'research', rest: 'Why?' });
  for (const words of ['Research the CLI', '/researching x', '/research', '/research   ', 'see /research x', '/build x']) assert.equal(slashAsk(words), null, words);
});

test("item triage --phase researching files the card researching owing the orchestrator's research brief, and item brief --kind research moves a discussing card there", async () => {
  auditEvents(ask('How slow is the CLI?'));
  const s = await store();
  await s.fileAsk(audit(), 'a1');
  const r = await board('item', 'triage', 'audit/T-1', '--title', 'perf(board): the CLI', '--phase', 'researching', '--summary', 'Measure it.', '--site', 'audit');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.deepEqual([t1().phase, t1().briefs.map((b) => [b.kind, Boolean(b.brief)])], ['researching', [['research', false]]]);
  assert.equal((await board('item', 'set', 'audit/T-1', '--phase', 'discussing', '--site', 'audit')).code, 0);
  assert.equal(t1().briefs, undefined);
  const draft = path.join(home, 'research-brief.md');
  fs.writeFileSync(draft, 'Time ten board commands through the CLI.\n');
  const brief = await board('item', 'brief', 'audit/T-1', '--kind', 'research', '--file', draft, '--site', 'audit');
  assert.deepEqual([brief.code, brief.err], [0, '']);
  assert.match(brief.out, /"Brief for research round 1" added to its notes; the board launches its research planner from it/);
  assert.deepEqual([t1().phase, t1().briefs.map((b) => [b.kind, b.brief.heading])], ['researching', [['research', 'Brief for research round 1']]]);
  assert.match((await board('item', 'set', 'audit/T-1', '--phase', 'ready', '--site', 'audit')).err, /reads researching, not staging/);
});

test("an ask starting /research is filed straight into researching, titled by its question, with its research brief written, so the board launches the planner with no triage", async () => {
  auditEvents(ask('/research How slow is the CLI?\nTime ten commands.'));
  const s = await store();
  assert.equal(await s.fileAsk(audit(), 'a1'), 'audit/T-1');
  assert.deepEqual([t1().title, t1().phase, typeof t1().sorted_at], ['How slow is the CLI?', 'researching', 'string']);
  const [entry] = t1().briefs;
  assert.deepEqual([entry.kind, entry.tap, entry.brief.heading, entry.brief.text], ['research', true, 'Brief for research round 1', 'How slow is the CLI?\nTime ten commands.']);
  assert.match(notes(), /## Brief for research round 1\nHow slow is the CLI\?\nTime ten commands\.\n/);
  const built = buildBoard({
    now: Date.parse('2026-12-04T10:01:00Z'), threads: {}, working: {}, prs: {}, owner: {}, events: [ask('/research How slow is the CLI?')],
    files: [{ slug: 'audit', agents: {}, itemFile: { items: [t1()] } }],
  });
  const card = built.items.find((i) => i.key === 'audit/T-1');
  assert.deepEqual([Boolean(card.isNew), card.phase, card.waits.map((w) => w.kind)], [false, 'researching', []]);
  assert.deepEqual(briefsDue(built.items), [{ key: 'audit/T-1', kind: 'research' }]);
  // item triage has nothing to do on it.
  assert.match((await board('item', 'triage', 'audit/T-1', '--title', 'perf: x', '--phase', 'discussing', '--summary', 'x', '--site', 'audit')).err, /is sorted \(researching\)/);
});

test("the board's research planner opens from its brief, and its builder done takes the card back to discussing once it posted its report; with no report it waits on the orchestrator", async () => {
  auditEvents(ask('/research How slow is the CLI?'));
  const s = await store();
  await s.fileAsk(audit(), 'a1');
  const started = await s.startPlanner(audit(), 'audit/T-1', 'research');
  assert.deepEqual([started.kind, started.model, started.brief.text], ['research', 'opus', 'How slow is the CLI?']);
  assert.equal(t1().briefs, undefined);
  assert.equal((await board('builder', 'start', 'audit/T-1', '--kind', 'research', '--site', 'audit')).code, 0);
  const bare = await board('builder', 'done', 'audit/T-1', '--site', 'audit');
  assert.equal(bare.code, 0, bare.err);
  assert.match(bare.out, /Its research planner ended without posting its report, so it waits on the orchestrator/);
  assert.deepEqual([t1().phase, thread().find((l) => l.line === 'planner-unasked')?.detail], ['researching', 'research']);

  assert.equal((await board('builder', 'start', 'audit/T-1', '--kind', 'research', '--site', 'audit')).code, 0);
  const page = path.join(home, 'report.md');
  fs.writeFileSync(page, '# CLI timings\n\nTen commands, 80 ms each.\n');
  const placed = await board('visual', 'add', 'audit/T-1', '--file', page, '--title', 'CLI timings', '--site', 'audit');
  assert.equal(placed.code, 0, placed.err);
  const done = await board('builder', 'done', 'audit/T-1', '--site', 'audit');
  assert.deepEqual([done.code, done.err], [0, '']);
  assert.equal(t1().phase, 'discussing');
  assert.equal(thread().filter((l) => l.line === 'planner-unasked').length, 1, 'a posted report leaves no fault');
});

test('the research brief reads and measures without committing, posts its report on the thread and its findings in the notes, and asks for no Implement', () => {
  const brief = researchBrief({ route: 'shop', key: 'w/A1', ref: '#7', title: 'perf: the CLI', notes: '/n/A1.md', kind: 'research', repo: '/r/shop', brief: { heading: 'Brief for research round 1', text: 'Time the CLI.' } });
  assert.match(brief, /^You are the headless research planner for task #7/);
  assert.match(brief, /builder start w\/A1 --kind research/);
  assert.match(brief, /never commit/i);
  assert.match(brief, /artifact add w\/A1 --file <report\.(?:html|md)> --title/);
  assert.match(brief, /item notes w\/A1/);
  assert.match(brief, /back to discussing/);
  assert.doesNotMatch(brief, /question add/);
  assert.doesNotMatch(brief, /prototype add/);
});
