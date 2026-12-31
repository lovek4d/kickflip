// docs/adr/2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md
// /name at the start of the owner's message or New task runs that Claude Code skill as its own agent on the task: only
// the owner's page sends one, only a listed skill runs, it reads and never edits, and its report lands in the thread.
// docs/adr/2026-12-25-0830-a-skill-runs-as-a-reader-and-a-report-that-fits-a-message-shows-in-the-thread.md
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { buildBoard, ITEM_EVENTS, orchestratorWaits, tapPlan, threadOf } from './domain.mjs';
import { briefsDue } from './briefs-due.mjs';
import { readEvents } from './files.mjs';
import { AGENT_KINDS, READER, SKILL, runsBeside } from './agent-kinds.mjs';
import { MIGRATIONS } from './migrations.mjs';
import { skillBrief } from './skill-brief.mjs';
import { launchAgent } from './agents.mjs';
import { launchRun } from './headless.mjs';
import { TOOLS, ROLES } from './mcp-tools.mjs';
import { listSkills, noteSkills, oweSkill, probeSkills, readSkills, refuseSkill, skillEntry } from './skills.mjs';
import { describeSkills } from './skill-files.mjs';
import { ownerKind } from './sign-in-paths.mjs';
import { builtBoard, storedThread } from './snapshot.mjs';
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

test('a skill run is a reader that names the skill: it goes beside the work in any phase, and takes turns only with other skills', () => {
  const due = skillEntry({ skill: 'grill-me', text: '', files: [] }, at(1));
  assert.deepEqual([due.kind, due.skill], [READER, 'grill-me']);
  assert.equal(Object.hasOwn(AGENT_KINDS, 'skill'), false, 'it is no kind of its own');
  assert.equal(runsBeside(READER, { lane: 'todo', briefs: [{ kind: READER, at: at(1), own: true }] }, true), true, 'on a task filed for a reader too');
  const card = (key, more) => ({ key, kind: 'work', lane: 'progress', agents: [], briefs: [due], ...more });
  const running = (kind, skill) => ({ kind, skill, started: at(3), done: null });
  const read = { kind: READER, at: at(1), brief: { heading: 'h', text: 't', at: at(1) } };
  assert.deepEqual(briefsDue([
    card('w/S1', { agents: [running('claude'), running(READER)] }),
    card('w/S2', { lane: 'todo', storedPhase: 'staging' }),
    card('w/S3', { lane: 'todo', storedPhase: 'ready' }),
    card('w/S4', { agents: [running(READER, 'teach')] }),
    card('w/S5', { lane: 'done' }),
    card('w/S6', { agents: [running(SKILL, 'teach')] }),
    card('w/S7', { agents: [running(READER, 'teach')], briefs: [read, due] }),
    card('w/S8', { lane: 'todo', storedPhase: 'discussing', agents: [running(READER)] }),
  ]).map((d) => [d.key, Boolean(d.skill)]), [['w/S1', true], ['w/S2', true], ['w/S3', true], ['w/S7', false], ['w/S8', true]], 'one at a time on a task, and none on a Done one');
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
  assert.match(EVENT_KINDS['skill-run'].line(JSON.parse(line), 'T-1'), /\/grill-me/);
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
  const started = await startBeside(audit(), 'audit/A1', READER, true);
  assert.match(started.agent, /^reader-\d+$/);
  const { kind, beside, brief } = record(started.agent);
  assert.deepEqual([kind, beside, brief.skill], ['reader', true, 'grill-me'], 'the record keeps the name');
  assert.deepEqual([a1().lane, a1().briefs], ['progress', undefined]);
  let sent;
  const log = path.join(tempDir('log-'), 'skill.log');
  fs.writeFileSync(log, `${INIT}\n`);
  await launchRun(audit(), started, { launch: async (args) => { sent = args; return { pid: process.pid, sessionId: 's1', log }; } });
  assert.equal(sent.prompt, '/grill-me the flow');
  assert.deepEqual([sent.role, sent.run.label, sent.deny], ['skill', '/grill-me', ['Edit', 'Write', 'NotebookEdit']]);
  assert.match(path.basename(sent.log), /^reader-A1-/);
  assert.match(sent.system, /mcp__kickflip__report_post \{"key":"audit\/A1"/);
  assert.match(sent.system, /\/up\/a\.png/);
  assert.deepEqual(await readSkills(audit()), ['grill-me', 'tdd'], 'the run brings the list up to date');
  await board('builder', 'done', 'audit/A1', '--agent', started.agent, '--site', 'audit');
});

test('claude gets one system prompt holding the MCP line and the board’s words, and the denied tools', async () => {
  const dir = tempDir('args-');
  const bin = fakeClaude('claude', `for a in "$@"; do printf '%s\\0' "$a" >> '${dir}/argv'; done\necho '${INIT}'`);
  const log = path.join(dir, 'run.log');
  await launchAgent({ kind: 'claude', cwd: dir, site: audit(), prompt: '/teach me', log, bin, role: 'skill', run: { key: 'audit/A1', agent: 'skill-1', label: '/teach' }, system: 'THE BOARD SAYS', deny: ['Edit', 'Write'] });
  // The launch answers once the log names the session, which the stand-in prints after its arguments are written.
  const argv = fs.readFileSync(path.join(dir, 'argv'), 'utf8').split('\0');
  assert.equal(argv[argv.indexOf('-p') + 1], '/teach me');
  assert.equal(argv.filter((a) => a === '--append-system-prompt').length, 1);
  const system = argv[argv.indexOf('--append-system-prompt') + 1];
  assert.match(system, /mcp__kickflip__ tools\.[^]*THE BOARD SAYS/);
  assert.equal(argv[argv.indexOf('--disallowedTools') + 1], 'Edit,Write');
});

test("a skill's brief says where to report and ask, changes no code and points writing skills to Start", () => {
  const b = 'kickflip board --site shop';
  const words = skillBrief({ route: 'shop', tools: false, key: 'w/A1', ref: 'T-1', title: 'Make it go', notes: '/s/a1.md', agent: 'skill-1', skill: 'tdd', cwd: '/r/shop' });
  for (const want of [`${b} report post w/A1`, `${b} visual add w/A1`, `${b} builder notes w/A1`, `${b} builder progress w/A1`, `${b} question add`, 'item:w/A1', `${b} item thread w/A1`, `${b} builder done w/A1 --agent skill-1`, '/s/a1.md', 'Start', 'AskUserQuestion', '/r/shop']) assert.ok(words.includes(want), want);
  assert.match(words, /skill itself makes an HTML page.*in place of the report/);
  assert.ok(ROLES.skill.includes('visual_add') && TOOLS.visual_add);
  assert.ok(!words.startsWith('/'), 'it is no prompt');
  assert.doesNotMatch(words, /answer post/);
  for (const name of ['question_add', 'report_post', 'item_thread', 'builder_done']) assert.ok(ROLES.skill.includes(name) && TOOLS[name], name);
  for (const name of ['item_set', 'agent_launch', 'item_notes']) assert.ok(!ROLES.skill.includes(name), name);
});

const owed = async (skill) => {
  place({ lane: 'progress', briefs: undefined });
  await oweSkill(audit(), 'audit/A1', { skill, text: '' });
  return startBeside(audit(), 'audit/A1', READER, true);
};
const FAILED = (name) => `/${name} ended without posting its report, so it waits on the orchestrator`;
const actor = (agent, skill) => ({ KICKFLIP_ACTOR: JSON.stringify({ role: 'skill', run: { key: 'audit/A1', agent, label: `/${skill}` } }) });

test('a run posts its report under its name, and one that ends with no report and no question says so and reads failed', async () => {
  const silent = await owed('teach');
  assert.equal((await board('builder', 'done', 'audit/A1', '--agent', silent.agent, '--site', 'audit')).code, 0);
  assert.deepEqual(thread().filter((m) => m.line === 'skill-unanswered').map((m) => m.text), [FAILED('teach')]);
  assert.equal(record(silent.agent).no_report, true);

  const spoke = await owed('teach');
  const file = path.join(tempDir('report-'), 'report.md');
  fs.writeFileSync(file, 'Weekly.\n');
  const r = await boardWith(['report', 'post', 'audit/A1', '--file', file, '--site', 'audit'], actor(spoke.agent, 'teach'));
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.deepEqual(thread().filter((m) => m.kind === 'report').map((m) => [m.who, m.text]), [['/teach', "/teach's report"]]);
  assert.match((await boardWith(['answer', 'post', 'audit/A1', '--text', 'Weekly.', '--site', 'audit'], actor(spoke.agent, 'teach'))).err, /posts its report with report post/);
  await board('builder', 'done', 'audit/A1', '--agent', spoke.agent, '--site', 'audit');
  assert.equal(record(spoke.agent).no_report, undefined);
  // The report's text is on its line, for the page to draw it whole where it fits.
  const [drawn] = (await storedThread(audit(), 'audit/A1')).filter((m) => m.kind === 'report');
  assert.deepEqual([drawn.agent, drawn.report], ['/teach', 'Weekly.\n']);

  // One whose process went without its done closes the same way.
  const gone = await owed('triage');
  const kept = audit('data', 'agents', `A1@${gone.agent}.json`);
  write(kept, { ...read(kept), session: { id: 's', pid: 999999, log: null, at: at(1) } });
  await closeGonePlanners(audit(), { alive: () => false, failure: () => null });
  assert.ok(record(gone.agent).done);
  assert.deepEqual(thread().filter((m) => m.line === 'skill-unanswered').map((m) => m.text), [FAILED('teach'), FAILED('triage')]);
});

// docs/adr/2026-12-31-1512-a-skill-that-makes-a-page-hands-it-back-as-a-visual.md
test('a run that placed a page and posted no report closes clean, and the wait names each of its pages that no later one replaced', async () => {
  const run = await owed('architecture');
  const file = path.join(tempDir('page-'), 'page.html');
  fs.writeFileSync(file, '<!doctype html><title>Before and after</title>');
  const add = async (title, ...more) => {
    const r = await boardWith(['visual', 'add', 'audit/A1', '--file', file, '--title', title, '--site', 'audit', ...more], actor(run.agent, 'architecture'));
    assert.equal(r.code, 0, r.err);
    return r.out.trim();
  };
  const draftPage = await add('Draft');
  await add('Before and after', '--replaces', draftPage);
  await add('The seams');
  const faults = () => thread().filter((m) => m.line === 'skill-unanswered').length;
  const before = faults();
  assert.equal((await board('builder', 'done', 'audit/A1', '--agent', run.agent, '--site', 'audit')).code, 0);
  assert.deepEqual([record(run.agent).no_report, faults()], [undefined, before]);
  const next = orchestratorWaits(await builtBoard(audit())).find((w) => w.key === 'audit/A1' && w.kind === 'run')?.next;
  assert.match(next, /Read \/architecture's pages, public\/visuals\/A1\/before-and-after\.html, public\/visuals\/A1\/the-seams\.html, which the owner ran/);
  assert.doesNotMatch(next, /draft\.html|\/architecture ended without/);
});

test("the owner's stop ends a running skill or reader alone, says so in their words, and leaves nothing owed, from an old page's reader-stop too", async (t) => {
  const run = await owed('teach');
  write(audit('data', 'agents', 'A1@reader-1.json'), { kind: 'reader', beside: true, label: 'Builder', model: 'opus', dispatched: 'hub', started: at(1), brief: { kind: 'reader', at: at(0), brief: { heading: 'h', text: 't', at: at(0) } } });
  const { base } = await startBoard(t, { site: audit(), port: 0, launch: async (args) => ({ pid: process.pid, sessionId: 's1', log: args.log }) });
  const stop = (id, kind = 'agent-stop') => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind, key: 'audit/A1', id }) });
  for (const kind of ['agent-stop', 'reader-stop']) assert.deepEqual([ownerKind(kind, {}), EVENT_KINDS[kind].wakes], [true, false]);
  const first = await stop(record(run.agent).started);
  assert.equal(first.status, 200, await first.clone().text());
  assert.ok(record(run.agent).stopped);
  assert.equal(record('reader-1').done, undefined, 'the reader beside it goes on');
  assert.equal(thread().at(-1).text, 'You stopped /teach');
  assert.equal(a1().briefs, undefined, 'nothing is owed');
  const again = await stop(record(run.agent).started);
  assert.deepEqual([again.status, /has just ended/.test((await again.json()).error)], [400, true]);

  assert.equal((await stop(at(1), 'reader-stop')).status, 200);
  assert.equal(thread().at(-1).text, 'You stopped the reader');
  assert.equal(a1().briefs, undefined, 'its brief is owed by nobody');
  fs.rmSync(audit('data', 'agents', 'A1@reader-1.json'));
});

test("the migration turns each stored skill's brief and queued launch into a reader's that names it", async () => {
  const entry = { kind: 'skill', at: at(1), skill: 'teach', ask: { text: 'x' }, brief: { at: at(1) } };
  place({ lane: 'progress', briefs: [entry] });
  write(audit('data', 'queued-planners.json'), { 'audit/A1#skill': { kind: 'skill', kept: entry }, 'audit/A1#reader': { kind: 'reader' } });
  await MIGRATIONS.find((m) => m.id === 'skill-to-reader').run({ site: audit() });
  assert.deepEqual(a1().briefs, [{ ...entry, kind: 'reader' }]);
  assert.deepEqual(read(audit('data', 'queued-planners.json')), { 'audit/A1#skill': { kind: 'reader', kept: { ...entry, kind: 'reader' } }, 'audit/A1#reader': { kind: 'reader' } });
  fs.rmSync(audit('data', 'queued-planners.json'));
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

test("a skill's own words lead with its name, and its task reads them", async () => {
  place({ lane: 'progress' });
  const started = at(20);
  write(audit('data', 'agents', 'A1@reader-1.json'), { kind: 'reader', beside: true, label: '/grill-me', model: 'opus', dispatched: 'hub', started, session: { id: 's1', at: started }, brief: { skill: 'grill-me' } });
  const r = await boardWith(['builder', 'progress', 'audit/A1', '--agent', 'reader-1', '--phase', 'reading', '--text', 'Reading the notes', '--site', 'audit'], actor('reader-1', 'grill-me'));
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.equal(thread().filter((m) => m.kind === 'status').at(-1).text, 'Running /grill-me: Reading the notes');
  const built = buildBoard({ fromWaves: false, events: [], owner: {}, prs: {}, now: Date.parse(at(30)), threads: { 'w/A1': thread() },
    files: [{ slug: 'w', agents: { A1: { 'reader-1': record('reader-1') } }, itemFile: { internal: true, items: [{ id: 'A1', title: 'feat: one', lane: 'progress' }] } }] }).items[0];
  assert.deepEqual(built.beside, [{ since: started, words: 'Running /grill-me · Reading the notes' }]);
  fs.rmSync(audit('data', 'agents', 'A1@reader-1.json'));
});

test('a task reads "running /name…" while a skill runs, beside a build and a reader, its thread row "/name · working", and its end waits on the orchestrator', () => {
  const up = (started) => ({ kind: READER, model: 'opus', beside: true, dispatched: 'hub', started, session: { id: 's', at: started } });
  const agents = { main: { kind: 'claude', model: 'opus', started: at(4) }, 'reader-0': up(at(18)), 'reader-1': { ...up(at(20)), brief: { skill: 'grill-me' } } };
  const events = [{ id: 'e1', ts: at(19), kind: 'skill-run', data: { key: 'w/A1', skill: 'grill-me', text: 'the flow', sendId: 's1' } }];
  const built = (records, item = {}) => buildBoard({ fromWaves: false, events, owner: {}, prs: {}, now: Date.parse(at(30)),
    files: [{ slug: 'w', agents: { A1: records }, itemFile: { internal: true, items: [{ id: 'A1', title: 'feat: one', lane: 'progress', ...item }] } }] }).items[0];
  const it = built(agents);
  assert.deepEqual(it.beside, [{ since: at(18), words: 'reading…' }, { since: at(20), words: 'running /grill-me…' }]);
  assert.equal(it.lane, 'progress');
  assert.equal(it.waits.some((w) => w.kind === 'reply'), false, 'the message waits on no orchestrator');
  assert.match(textOf(ui.workLines({ ...it, blockedBy: [] })), /reading… \(12m\) running \/grill-me… \(10m\)/);
  const over = (more = {}) => ({ ...agents, 'reader-1': { ...agents['reader-1'], done: at(25), ...more } });
  const next = (records) => built(records).waits.find((w) => w.kind === 'run')?.next;
  assert.deepEqual(built(over()).beside, [{ since: at(18), words: 'reading…' }]);
  assert.match(next(over({ report: 'w__A1-1.report.md' })), /Read \/grill-me's report, data\/run-notes\/w__A1-1\.report\.md, .*fix or file.*nothing in it needs doing; don't repeat what it says/);
  assert.match(next(over({ no_report: true })), /\/grill-me ended without its report: .*questions/);
  assert.equal(next(over({ stopped: { run: '/grill-me', at: at(25) } })), undefined, 'a stopped one owes nothing');
  assert.equal(next({ 'skill-1': { kind: SKILL, started: at(20), done: at(25), brief: { skill: 'grill-me' } } }), undefined, 'one of the past kind waits on nobody');
  const inReview = built({ 'reader-1': over({ report: 's.md' })['reader-1'] }, { lane: 'review', merge_ready: { branch: 'A1', at: at(12) } });
  assert.deepEqual([inReview.lane, inReview.waits.find((w) => w.kind === 'run')?.since], ['review', at(25)], 'on a task In Review too');
  // One answer ends the wait of every run before it, so runs that ended together are all named.
  assert.match(next({ ...over({ report: 's.md' }), 'reader-0': { ...agents['reader-0'], done: at(24), report: 'r.md' }, 'reader-2': { ...agents['reader-1'], started: at(26), done: at(27), report: 'z.md', brief: { skill: 'audit' } } }),
    /^Read the .*r\.md.*Then: Read \/grill-me's report.*s\.md.*Then: Read \/audit's report.*z\.md/);
  // A reader that ended first still waits after the owner starts a skill.
  assert.match(next({ 'reader-0': { ...agents['reader-0'], done: at(19), report: 'r.md' }, 'reader-1': agents['reader-1'] }), /r\.md/);

  const msgs = threadOf('w/A1', { agents, events });
  const typed = msgs.find((m) => m.eventId === 'e1');
  assert.deepEqual([typed.who, typed.text, typed.state], ['love', '/grill-me the flow', 'answered']);
  const skillRow = (records, more = {}) => ui.threadMessages(threadOf('w/A1', { agents: { 'reader-1': records['reader-1'] ?? records }, events, ...more }));
  assert.match(textOf(skillRow(agents)), /^You \/grill-me the flow \S+ [ap]m \/grill-me · working \(10m\) · notes · stop/);
  assert.match(skillRow(agents), /class="link-text run-stop" data-agent-stop="[^"]+" data-what="skill" data-name="\/grill-me">stop</);
  const reader = ui.threadMessages(threadOf('w/A1', { agents: { 'reader-0': agents['reader-0'] } }));
  assert.match(textOf(reader), /Claude Opus reader · working \(12m\) · notes · stop/);
  /** @type {[object, string, RegExp][]} */
  const ends = [[{ report: 'r.md' }, 'waiting', /\/grill-me · waiting \(5m\) · notes · [^S]*$/], [{ no_report: true }, 'failed', /\/grill-me · failed · notes/], [{ stopped: { run: '/grill-me', at: at(25) } }, 'stopped', /\/grill-me · stopped · notes/]];
  for (const [more, state, words] of ends) {
    const html = skillRow(over(more));
    assert.match(textOf(html), words, state);
    assert.match(html, new RegExp(`run-row ${state}${state === 'failed' ? ' fault' : ''}`));
    assert.doesNotMatch(html, /data-agent-stop/, 'only a running one stops');
  }
  const answered = [{ ts: at(26), who: 'claude', text: 'Filed it.', actor: { role: 'orchestrator' } }];
  assert.match(textOf(skillRow(over({ report: 'r.md' }), { lines: answered })), /\/grill-me · finished · notes/);
  // A record and lines of the past kind draw as they are.
  assert.match(textOf(skillRow({ kind: SKILL, started: at(20), done: at(25), brief: { skill: 'teach' } }, { lines: [{ ts: at(24), who: '/teach', kind: 'agent-answer', text: 'Weekly.' }] })), /\/teach Weekly\. .*\/teach · finished/);
});
