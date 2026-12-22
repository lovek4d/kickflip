// docs/adr/2026-12-21-0227-a-visual-is-an-html-page-and-a-written-answer-is-a-thread-message.md: a research or reviewer
// agent's written answer is its own message in the task's thread, whole and under its name, never the orchestrator's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { buildBoard, threadOf } from './domain.mjs';
import { stampEnv } from './actor.mjs';
import { ROLES } from './mcp-tools.mjs';
import { researchBrief, reviewerBrief, VISUAL_SHELL } from './agent-briefs.mjs';
import { board, boardWith, home, site, write, lines } from './board-fixture.mjs';

const audit = (...p) => site('audit', ...p);
const thread = () => (fs.existsSync(audit('data', 'threads', 'audit__A1.jsonl')) ? lines(audit('data', 'threads', 'audit__A1.jsonl')) : []);
const draft = (words) => { const file = path.join(home, 'answer.md'); fs.writeFileSync(file, words); return file; };
const RUNS = {
  research: { role: 'planner', agent: 'main', label: 'Research planner', file: 'A1.json' },
  reviewer: { role: 'reviewer', agent: 'reviewer-1', label: 'Reviewer', file: 'A1@reviewer-1.json' },
  grill: { role: 'planner', agent: 'main', label: 'Grill planner', file: 'A1.json' },
};
// Runs answer post as the agent of kind on audit/A1.
function post(kind, words, ...flags) {
  const { role, agent, label, file } = RUNS[kind];
  write(audit('data', 'agents', file), { kind, model: 'opus', label, started: '2026-12-21T10:00:00.000Z' });
  return boardWith(['answer', 'post', 'audit/A1', '--file', draft(words), ...flags, '--site', 'audit'], stampEnv(role, { key: 'audit/A1', agent, label }));
}

test("a research or reviewer agent's answer is one thread message under its own name, whole at any length, with its refs", async () => {
  const long = `# The CLI takes 80 ms\n\n${'Measured ten times. '.repeat(400)}\n\nSee {ref1}.`;
  const r = await post('research', long, '--ref', '{"type":"pr","project":"o/r","id":12}');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.equal((await post('reviewer', 'The lock holds.')).code, 0);
  const [research, reviewer] = thread();
  assert.deepEqual([research.who, research.kind, research.text], ['Research planner', 'agent-answer', long]);
  assert.equal(research.refs.length, 1);
  assert.deepEqual([reviewer.who, reviewer.kind, reviewer.text], ['Reviewer', 'agent-answer', 'The lock holds.']);
});

test("only a research, reviewer or skill agent posts an answer, on its own task, and it names nothing the owner can't open or read", async () => {
  const own = /a research, reviewer or skill agent's own answer/;
  assert.match((await board('answer', 'post', 'audit/A1', '--file', draft('Mine.'), '--site', 'audit')).err, own);
  assert.match((await post('grill', 'Mine.')).err, own);
  assert.match((await post('research', '  \n')).err, /--file/);
  assert.match((await post('research', 'See /tmp/report.md')).err, /names a path the owner can't open/);
  assert.match((await post('research', 'See #12.')).err, /--ref/);
  assert.deepEqual(thread(), []);
});

const at = (n) => `2026-12-21T10:${String(n).padStart(2, '0')}:00.000Z`;
const said = { ts: at(5), who: 'Research planner', kind: 'agent-answer', text: 'It takes **80 ms**.' };
const agents = { main: { kind: 'research', model: 'opus', label: 'Research planner', started: at(1), done: at(6) } };

test("the thread draws it as that agent's message beside its run's row, and the run still waits on the orchestrator", () => {
  const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
  for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
    vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
  }
  const msgs = threadOf('w/A1', { agents, lines: [said] });
  const html = context.BoardUI.threadMessages(msgs);
  assert.match(html, /<div class="msg other">\s*<div class="who">Research planner<\/div>/);
  assert.match(html, /<strong>80 ms<\/strong>/);
  assert.match(html, /run-row waiting/);
  assert.equal(msgs.find((m) => m.finished).waiting, true, 'its own answer answers nothing');
});

test("it counts as unread, and answers no message of the owner's", () => {
  const card = buildBoard({
    now: Date.parse(at(9)), working: {}, prs: {}, owner: {}, threads: { 'w/A1': [said] },
    events: [{ id: 'm1', ts: at(2), kind: 'item-message', data: { key: 'w/A1', text: 'How slow?' } }],
    files: [{ slug: 'w', agents: { A1: agents }, itemFile: { items: [{ id: 'A1', title: 'perf: the CLI', lane: 'todo', phase: 'discussing' }] } }],
  }).items.find((i) => i.key === 'w/A1');
  assert.ok(card.othersAt.includes(said.ts));
  assert.ok(card.waits.some((w) => w.kind === 'reply'), 'the owner still waits on the orchestrator');
});

test("the research and reviewer briefs send a written answer to the thread, and a page only for what is drawn", () => {
  const card = { route: 'shop', key: 'w/A1', ref: '#7', title: 'perf: the CLI', notes: '/n/A1.md', thread: '/t/A1.jsonl', text: undefined, worktree: undefined, repo: '/r/shop', base: 'main', brief: { heading: 'Brief', text: 'Time the CLI.' } };
  const research = researchBrief(card);
  const reviewer = reviewerBrief({ ...card, agent: 'reviewer-1', target: 'plan' });
  for (const brief of [research, reviewer]) assert.ok(brief.includes('kickflip board --site shop answer post w/A1 --file <answer.md>'));
  assert.ok(research.indexOf('answer post') < research.indexOf('visual add'));
  assert.ok(research.includes(VISUAL_SHELL));
  assert.match(research, /visual add w\/A1 --file <page\.html> --title/);
  assert.doesNotMatch(research, /\.md report|report\.md/);
  for (const role of ['planner', 'reviewer']) assert.ok(ROLES[role].includes('answer_post'), role);
});
