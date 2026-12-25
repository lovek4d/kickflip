// docs/adr/2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md
// /name at the start of the owner's message or New task runs that Claude Code skill as its own agent on the task: only
// the owner's page sends one, only a listed skill runs, it reads and never edits, and its answer lands in the thread.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { buildBoard, ITEM_EVENTS, tapPlan, threadOf } from './domain.mjs';
import { briefsDue } from './briefs-due.mjs';
import { readEvents } from './files.mjs';
import { SKILL, beside, plans } from './agent-kinds.mjs';
import { skillBrief } from './skill-brief.mjs';
import { launchAgent } from './agents.mjs';
import { launchRun } from './headless.mjs';
import { TOOLS, ROLES } from './mcp-tools.mjs';
import { listSkills, noteSkills, oweSkill, probeSkills, readSkills, refuseSkill } from './skills.mjs';
import { describeSkills } from './skill-files.mjs';
import { ownerKind } from './sign-in-paths.mjs';
import { closeGonePlanners, startBeside } from './planner-runs.mjs';
import { board, boardWith, home, site, read, write, lines } from './board-fixture.mjs';
import { EVENT_KINDS, recordOnly } from '../bin/event-lines.mjs';
import { startBoard } from '../shared/start-board.mjs';
import { listBoard } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { fixedDate } from '../shared/fixed-clock.mjs';

const audit = (...p) => site('audit', ...p);
beforeEach(() => { process.env.HOME = home; listBoard(audit()); });
const at = (m) => `2026-12-22T10:${String(m).padStart(2, '0')}:00.000Z`;
const a1 = () => read(audit('data', 'items.json')).items.find((i) => i.id === 'A1');
const thread = () => { try { return lines(audit('data', 'threads', 'audit__A1.jsonl')); } catch { return []; } };
const record = (agent) => read(audit('data', 'agents', `A1@${agent}.json`));
// The board's one task, none of it ready, so a server started on the board has no build to launch.
const place = (fields) => write(audit('data', 'items.json'), { ...read(audit('data', 'items.json')), items: [{ ...a1(), title: 'feat(board): one', phase: undefined, ...fields }] });

// The page's helpers, in a sandbox as ui.test.mjs loads them.
const context = vm.createContext({ Date: fixedDate(() => Date.parse(at(30))), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const textOf = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('a skill is read only from the start of a message; a path, a later word and plain text are no skill', async () => {
  const list = async () => ['grill-me', 'anthropic-skills:pdf'];
  const of = async (value) => { const found = await ui.skillIn(value, list); return found && { ...found }; };
  assert.deepEqual(await of('/grill-me weekly or monthly?\nBeans.'), { skill: 'grill-me', text: 'weekly or monthly?\nBeans.' });
  assert.deepEqual(await of('  /grill-me'), { skill: 'grill-me', text: '' });
  assert.deepEqual(await of('/anthropic-skills:pdf read it'), { skill: 'anthropic-skills:pdf', text: 'read it' });
  for (const text of ['Look at /grill-me', '/tmp/out.log is empty', '/', 'plain', '']) assert.equal(await of(text), null, text);
});

test('a name that is no skill is refused, a removed word such as /grill like any other', async () => {
  for (const name of ['grill', 'visual', 'nope']) await assert.rejects(ui.skillIn(`/${name} the flow`, async () => ['grill-me']), (/** @type {any} */ e) => e.reason === `/${name} not found, message not sent`);
});

test('a skill run is a planner beside the work: it writes no code, starts no card and waits for no slot', () => {
  assert.deepEqual([plans({ kind: SKILL }), beside({ kind: SKILL })], [true, true]);
  const due = { kind: SKILL, skill: 'grill-me', at: at(1), brief: { at: at(1) } };
  const card = (key, more) => ({ key, kind: 'work', lane: 'progress', agents: [], briefs: [due], ...more });
  const running = (kind) => ({ kind, started: at(3), done: null });
  assert.deepEqual(briefsDue([
    card('w/S1', { agents: [running('claude'), running('reader')] }),
    card('w/S2', { lane: 'todo', storedPhase: 'staging' }),
    card('w/S3', { lane: 'todo', storedPhase: 'ready' }),
    card('w/S4', { agents: [running(SKILL)] }),
    card('w/S5', { lane: 'done' }),
  ]).map((d) => d.key), ['w/S1', 'w/S2', 'w/S3'], 'one at a time on a task, and none on a Done one');
});

test("the owner's skill-run records its event and owes the run; a Done task refuses it", () => {
  const card = { key: 'w/A1', ref: 'T-1', kind: 'work', lane: 'progress' };
  const body = { key: 'w/A1', skill: 'grill-me', text: 'the flow', files: [{ path: '/up/a.png' }] };
  assert.deepEqual(tapPlan(card, 'skill-run', body), [{ do: 'event' }, { do: 'skill', ask: { skill: 'grill-me', text: 'the flow', files: [{ path: '/up/a.png' }] } }]);
  assert.partialDeepStrictEqual(tapPlan({ ...card, lane: 'done' }, 'skill-run', body), { refuse: { status: 409 } });
  assert.ok(ITEM_EVENTS.includes('skill-run'));
  assert.equal(ownerKind('skill-run', body), true, 'no process without the sign-in posts one');
  const line = JSON.stringify({ id: 'e1', ts: at(1), kind: 'skill-run', data: body });
  assert.equal(recordOnly(line), true, 'it wakes no session');
  assert.match(EVENT_KINDS['skill-run'].line(JSON.parse(line), 'T-1', {}), /\/grill-me/);
});

test('a board server takes a skill from the signed-in owner alone, and only one it lists', async (t) => {
  place({ lane: 'progress' });
  await noteSkills(audit(), ['grill-me', 'kickflip', 'kickflip-hooks:x', 'research']);
  const launched = [];
  const start = (signedIn) => startBoard(t, { site: audit(), port: 0, signedIn: () => signedIn, launch: async (args) => { launched.push(args); return { pid: process.pid, sessionId: 's1', log: args.log }; } });
  const { base, changed, settled } = await start(true);
  const post = async (url, body) => { const r = await fetch(`${url}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
  assert.deepEqual((await (await fetch(`${base}/api/skills`)).json()).skills, ['grill-me', 'research'], "kickflip's own are left out");
  const refused = await post(base, { kind: 'skill-run', key: 'audit/A1', skill: 'grill', text: 'x' });
  assert.deepEqual([refused.status, refused.error], [400, '/grill not found, message not sent']);
  assert.equal((await post(base, { kind: 'ask', skill: 'nope', text: 'x' })).status, 400);
  assert.equal(a1().briefs, undefined);

  const { base: agent } = await start(false);
  for (const body of [{ kind: 'skill-run', key: 'audit/A1', skill: 'grill-me', text: 'x' }, { kind: 'ask', skill: 'grill-me', text: 'x' }, { kind: 'item-message', key: 'audit/A1', skill: 'grill-me', text: 'x' }]) {
    assert.equal((await post(agent, body)).status, 401, body.kind);
  }
  // Slack, GitHub, Linear, a handoff and the CLI post an ask's words alone, and /name in them stays text.
  assert.equal((await post(agent, { kind: 'ask', text: '/grill-me from Slack', slack: {} })).status, 200);
  const asks = (await readEvents(audit())).filter((e) => e.kind === 'ask' && /from Slack/.test(e.data.text));
  assert.deepEqual(asks.map((e) => [e.data.text, e.data.skill]), [['/grill-me from Slack', undefined]]);
  const filed = read(audit('data', 'items.json')).items.find((i) => i.from_ask === asks[0].id);
  assert.equal(filed.briefs, undefined);

  // The owner's New task files the task and owes the run there.
  assert.equal((await post(base, { kind: 'ask', skill: 'grill-me', text: 'Weekly or monthly?', sendId: 'ask-1' })).status, 200);
  const own = read(audit('data', 'items.json')).items.find((i) => i.from_ask === 'ask-1');
  assert.equal(own.title, 'Weekly or monthly?');
  changed(path.join('data', 'items.json'));
  await settled();
  const run = launched.find((l) => l.run.key === `audit/${own.id}`);
  assert.deepEqual([run?.prompt, run?.role], ['/grill-me Weekly or monthly?', 'skill']);
});

test('the list is kept from each run, changed only when it changes, and comes from one short run when there is none', async () => {
  const dir = tempDir('skills-');
  assert.equal(await readSkills(dir), null);
  let probes = 0;
  const probe = async () => { probes++; return ['wait', 'kickflip']; };
  assert.deepEqual(await Promise.all([listSkills(dir, { probe }), listSkills(dir, { probe })]), [['wait'], ['wait']]);
  assert.equal(probes, 1, 'two reads at once share the run');
  assert.deepEqual(await listSkills(dir, { probe }), ['wait']);
  await noteSkills(dir, ['wait', 'tdd']);
  assert.deepEqual(await readSkills(dir), ['wait', 'tdd']);
  await assert.rejects(refuseSkill(dir, 'nope'), { message: '/nope not found, message not sent' });
  await refuseSkill(dir, 'tdd');
});

// docs/adr/2026-12-24-0150-typing-a-slash-and-a-letter-lists-the-skills.md
test("each skill's description is read from its own file at every ask; a built-in one, a missing file and an unreadable one have none", async (t) => {
  const own = tempDir('skills-home-');
  const repo = tempDir('skills-repo-');
  const put = (dir, file, front) => { const f = path.join(dir, file, 'SKILL.md'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `---\nname: x\n${front}\n---\n\n# Body\ndescription: not this\n`); return f; };
  const mine = path.join('.claude', 'skills');
  const plugin = path.join(own, 'cache', 'tools', '1.0.0');
  const here = path.join(own, 'cache', 'here', '2.0.0');
  const first = put(own, path.join(mine, 'plain'), 'description: Says what: it does.\nlicense: MIT');
  put(own, path.join(mine, 'quoted'), 'description: "Say \\"hi\\", then stop."');
  put(own, path.join(mine, 'single'), "description: 'It''s one.'");
  put(own, path.join(mine, 'folded'), 'description: >\n  Two lines\n  in one.\n\n  And more.\nlicense: MIT');
  put(own, path.join(mine, 'wrapped'), 'description: Goes on\n  below.');
  put(own, path.join(mine, 'both'), 'description: Mine wins.');
  put(own, path.join(mine, 'bare'), 'license: MIT');
  put(own, path.join(mine, 'synced', 'bucket', 'pdf'), 'description: Reads PDFs.');
  put(repo, path.join(mine, 'both'), 'description: The repo’s.');
  put(repo, path.join(mine, 'deploy'), 'description: Ships it.');
  put(plugin, path.join('skills', 'review'), 'description: Reviews.');
  put(here, path.join('skills', 'local'), 'description: This repo’s.');
  fs.mkdirSync(path.join(own, mine, 'folder', 'SKILL.md'), { recursive: true });
  fs.mkdirSync(path.join(own, '.claude', 'plugins'), { recursive: true });
  const installed = path.join(own, '.claude', 'plugins', 'installed_plugins.json');
  fs.writeFileSync(installed, JSON.stringify({ version: 2, plugins: {
    'tools@market': [{ scope: 'user', installPath: plugin }],
    'here@market': [{ scope: 'project', projectPath: '/elsewhere', installPath: plugin }, { scope: 'project', projectPath: repo, installPath: here }],
  } }));
  const names = ['plain', 'quoted', 'single', 'folded', 'wrapped', 'both', 'bare', 'deploy', 'folder', 'loop', 'tools:review', 'here:local', 'gone:x', 'anthropic-skills:pdf'];
  assert.deepEqual(await describeSkills(names, { home: own, repo }), {
    plain: 'Says what: it does.', quoted: 'Say "hi", then stop.', single: "It's one.", folded: 'Two lines in one. And more.', wrapped: 'Goes on below.',
    both: 'Mine wins.', deploy: 'Ships it.', 'tools:review': 'Reviews.', 'here:local': 'This repo’s.', 'anthropic-skills:pdf': 'Reads PDFs.',
  });
  fs.writeFileSync(first, '---\ndescription: Edited.\n---\n');
  fs.writeFileSync(installed, 'not json');
  assert.deepEqual(await describeSkills(['plain', 'tools:review'], { home: own, repo }), { plain: 'Edited.' });
  assert.deepEqual(await describeSkills(['plain'], { home: own, repo: null }), { plain: 'Edited.' }, 'a board with no repo still has its owner’s');

  // The server gives them beside the names, which data/skills.json keeps alone.
  place({ lane: 'progress', briefs: undefined });
  put(home, path.join(mine, 'grill-me'), 'description: A relentless interview.');
  const { base } = await startBoard(t, { site: audit(), port: 0, launch: async (args) => ({ pid: process.pid, sessionId: 's1', log: args.log }) });
  await noteSkills(audit(), ['grill-me', 'loop']);
  assert.deepEqual(await (await fetch(`${base}/api/skills`)).json(), { skills: ['grill-me', 'loop'], descriptions: { 'grill-me': 'A relentless interview.' } });
  assert.deepEqual(read(audit('data', 'skills.json')), { skills: ['grill-me', 'loop'] });
});

// A claude that prints an init event naming its arguments' skills, then stays up as a run at work does.
function fakeClaude(name, body) {
  const bin = path.join(tempDir('claude-'), name);
  fs.writeFileSync(bin, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return bin;
}
const INIT = JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1', skills: ['grill-me', 'tdd'] });

test('the short run is stopped as soon as it lists its skills, and one that lists none says so', async () => {
  // The stand-in never answers, so a list means nothing waited for it to.
  const bin = fakeClaude('claude', `echo '${INIT}'\nexec tail -f /dev/null`);
  assert.deepEqual(await probeSkills(home, { bin }), ['grill-me', 'tdd']);
  await assert.rejects(probeSkills(home, { bin: fakeClaude('claude', 'exit 1') }), /couldn’t list/i);
});

test("a skill's prompt opens with /name and the owner's words; the board's words are the system prompt, and editing is denied", async () => {
  await noteSkills(audit(), ['old']);
  place({ lane: 'progress', briefs: undefined });
  await oweSkill(audit(), 'audit/A1', { skill: 'grill-me', text: 'the flow', files: [{ path: '/up/a.png', name: 'a.png' }] });
  const started = await startBeside(audit(), 'audit/A1', SKILL);
  assert.match(started.agent, /^skill-\d+$/);
  assert.equal(record(started.agent).brief.skill, 'grill-me', 'the record keeps the name');
  assert.deepEqual([a1().lane, a1().briefs], ['progress', undefined]);
  let sent;
  const log = path.join(tempDir('log-'), 'skill.log');
  fs.writeFileSync(log, `${INIT}\n`);
  await launchRun(audit(), started, { launch: async (args) => { sent = args; return { pid: process.pid, sessionId: 's1', log }; } });
  assert.equal(sent.prompt, '/grill-me the flow');
  assert.deepEqual([sent.role, sent.run.label, sent.builder, sent.deny], ['skill', '/grill-me', false, ['Edit', 'Write', 'NotebookEdit']]);
  assert.match(path.basename(sent.log), /^skill-A1-/);
  assert.match(sent.system, /mcp__kickflip__answer_post \{"key":"audit\/A1"/);
  assert.match(sent.system, /\/up\/a\.png/);
  assert.deepEqual(await readSkills(audit()), ['grill-me', 'tdd'], 'the run brings the list up to date');
  await board('builder', 'done', 'audit/A1', '--agent', started.agent, '--site', 'audit');
});

test('claude gets one system prompt holding the MCP line and the board’s words, and the denied tools', async () => {
  const dir = tempDir('args-');
  const bin = fakeClaude('claude', `for a in "$@"; do printf '%s\\0' "$a" >> '${dir}/argv'; done\necho '${INIT}'`);
  const log = path.join(dir, 'run.log');
  await launchAgent({ kind: 'claude', cwd: dir, site: audit(), prompt: '/teach me', log, bin, role: 'skill', run: { key: 'audit/A1', agent: 'skill-1', label: '/teach' }, system: 'THE BOARD SAYS', deny: ['Edit', 'Write'], builder: false });
  // The launch answers once the log names the session, which the stand-in prints after its arguments are written.
  const argv = fs.readFileSync(path.join(dir, 'argv'), 'utf8').split('\0');
  assert.equal(argv[argv.indexOf('-p') + 1], '/teach me');
  assert.equal(argv.filter((a) => a === '--append-system-prompt').length, 1);
  const system = argv[argv.indexOf('--append-system-prompt') + 1];
  assert.match(system, /mcp__kickflip__ tools\.[^]*THE BOARD SAYS/);
  assert.equal(argv[argv.indexOf('--disallowedTools') + 1], 'Edit,Write');
});

test("a skill's brief says where to answer and ask, changes no code and points writing skills to Start", () => {
  const b = 'kickflip board --site shop';
  const words = skillBrief({ route: 'shop', tools: false, key: 'w/A1', ref: 'T-1', title: 'Make it go', notes: '/s/a1.md', agent: 'skill-1', skill: 'tdd', cwd: '/r/shop' });
  for (const want of [`${b} answer post w/A1`, `${b} question add`, 'item:w/A1', `${b} item thread w/A1`, `${b} builder done w/A1 --agent skill-1`, '/s/a1.md', 'Start', 'AskUserQuestion', '/r/shop']) assert.ok(words.includes(want), want);
  assert.ok(!words.startsWith('/'), 'it is no prompt');
  for (const name of ['question_add', 'answer_post', 'item_thread', 'builder_done']) assert.ok(ROLES.skill.includes(name) && TOOLS[name], name);
  for (const name of ['item_set', 'agent_launch', 'item_notes']) assert.ok(!ROLES.skill.includes(name), name);
});

const owed = async (skill) => {
  place({ lane: 'progress', briefs: undefined });
  await oweSkill(audit(), 'audit/A1', { skill, text: '' });
  return startBeside(audit(), 'audit/A1', SKILL);
};
const actor = (agent, skill) => ({ KICKFLIP_ACTOR: JSON.stringify({ role: 'skill', run: { key: 'audit/A1', agent, label: `/${skill}` } }) });

test('a run answers in the thread under its name, and one that ends with no answer and no question says so', async () => {
  const silent = await owed('teach');
  assert.equal((await board('builder', 'done', 'audit/A1', '--agent', silent.agent, '--site', 'audit')).code, 0);
  assert.deepEqual(thread().filter((m) => m.line === 'skill-unanswered').map((m) => m.text), ['/teach ended without an answer']);

  const spoke = await owed('teach');
  const r = await boardWith(['answer', 'post', 'audit/A1', '--text', 'Weekly.', '--site', 'audit'], actor(spoke.agent, 'teach'));
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.deepEqual(thread().filter((m) => m.kind === 'agent-answer').map((m) => [m.who, m.text]), [['/teach', 'Weekly.']]);
  await board('builder', 'done', 'audit/A1', '--agent', spoke.agent, '--site', 'audit');

  // One whose process went without its done closes the same way.
  const gone = await owed('triage');
  const file = audit('data', 'agents', `A1@${gone.agent}.json`);
  write(file, { ...read(file), session: { id: 's', pid: 999999, log: null, at: at(1) } });
  await closeGonePlanners(audit(), { alive: () => false, failure: () => null });
  assert.ok(record(gone.agent).done);
  assert.deepEqual(thread().filter((m) => m.line === 'skill-unanswered').map((m) => m.text), ['/teach ended without an answer', '/triage ended without an answer']);
});

test("agent stop stops the running skill and leaves a session's build beside it", async () => {
  const run = await owed('teach');
  write(audit('data', 'agents', 'A1.json'), { kind: 'claude', model: 'opus', started: at(1) });
  const r = await board('agent', 'stop', 'audit/A1', '--site', 'audit');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /\/teach stopped/);
  assert.ok(record(run.agent).done);
  assert.equal(read(audit('data', 'agents', 'A1.json')).done, undefined);
  assert.equal(thread().at(-1).text, '/teach stopped by orchestrator');
  assert.match((await board('agent', 'stop', 'audit/A1', '--agent', run.agent, '--site', 'audit')).err, /has no agent .* running/);
  fs.rmSync(audit('data', 'agents', 'A1.json'));
});

test('the task and its thread read "Running /name" while it runs, beside a build, and the thread shows what the owner typed', () => {
  const agents = { main: { kind: 'claude', model: 'opus', started: at(4) }, 'skill-1': { kind: SKILL, model: 'opus', started: at(20), brief: { skill: 'grill-me' } } };
  const events = [{ id: 'e1', ts: at(19), kind: 'skill-run', data: { key: 'w/A1', skill: 'grill-me', text: 'the flow', sendId: 's1' } }];
  const built = (records, item = {}) => buildBoard({ fromWaves: false, events, owner: {}, prs: {}, now: Date.parse(at(30)),
    files: [{ slug: 'w', agents: { A1: records }, itemFile: { internal: true, items: [{ id: 'A1', title: 'feat: one', lane: 'progress', ...item }] } }] }).items[0];
  const it = built(agents);
  assert.deepEqual(it.skillRun, { skill: 'grill-me', since: at(20) });
  assert.equal(it.lane, 'progress');
  assert.equal(it.waits.some((w) => w.kind === 'reply'), false, 'the message waits on no orchestrator');
  assert.match(textOf(ui.workLines({ ...it, blockedBy: [] })), /Running \/grill-me \(10m\)/);
  const over = { ...agents, 'skill-1': { ...agents['skill-1'], done: at(25) } };
  assert.equal(built(over).skillRun, null);
  assert.equal(built(over).waits.some((w) => w.kind === 'run'), false, "its answer is the owner's");

  const msgs = threadOf('w/A1', { agents, events });
  const typed = msgs.find((m) => m.eventId === 'e1');
  assert.deepEqual([typed.who, typed.text, typed.state], ['love', '/grill-me the flow', 'answered']);
  assert.match(textOf(ui.threadMessages(msgs)), /Running \/grill-me \(10m\) · notes/);
  assert.match(textOf(ui.threadMessages(threadOf('w/A1', { agents: over, events }))), /\/grill-me · finished · notes/);
});
