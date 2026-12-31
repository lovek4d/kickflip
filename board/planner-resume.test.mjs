// [Every agent resumes where it stopped](../docs/adr/2026-12-26-0019-every-agent-resumes-where-it-stopped.md)
// Each kind of planner, launched by a board server in this process, stopped by each thing that stops one.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { startBoard } from '../shared/start-board.mjs';
import { asActor, ORCHESTRATOR } from './actor.mjs';
import { BoardError } from './checks.mjs';
import { resumesDue } from './briefs-due.mjs';
import { carryOn, pidAlive } from './headless.mjs';
import { MIGRATIONS } from './migrations.mjs';
import { skillEntry } from './skills.mjs';
import { builtBoard } from './snapshot.mjs';
import { stopAgent } from './stop.mjs';
import { resumableRuns } from './resumable-runs.mjs';
import { addPrototype, addQuestions, stageImplement, writeBrief } from './store.mjs';
import { addVisual, postReport } from './thread-posts.mjs';
import { visualWait } from './visual-requests.mjs';
import { CONTEXT_CAP, setAgentModel, setResumeUpTo, setThinking } from '../shared/hub-settings.mjs';

process.env.KICKFLIP_HUB_PORT = '1';

const AT = '2026-12-26T00:00:00.000Z';
const HOUR = 3600_000;
const brief = (kind) => ({ kind, at: AT, brief: { heading: `Brief for ${kind} round 1`, text: `Cover the ${kind}.`, at: AT } });
// Each kind on a card where it launches from its brief, and the words that brief hands it.
const KINDS = {
  grill: { item: { phase: 'discussing', briefs: [brief('grill')] }, says: /Cover the grill\./ },
  prototype: { item: { phase: 'discussing', briefs: [brief('prototype')] }, says: /Cover the prototype\./ },
  'page reader': { item: { phase: 'discussing', visual_requests: [{ id: 'e1', at: AT, readers: [AT] }], briefs: [{ ...brief('reader'), brief: { ...brief('reader').brief, model: 'sonnet', report: 'page' } }] }, says: /Cover the reader\./ },
  reader:{ item: { phase: 'discussing', briefs: [brief('reader')] }, says: /Cover the reader\./ },
  skill: { item: { phase: 'discussing', briefs: [skillEntry({ skill: 'tidy', text: 'Look at the footer', files: undefined }, AT)] }, says: /^\/tidy Look at the footer/ },
};

// A board of one task, P1, and its server. runs holds each launch's arguments, its pid, and whether the launch before it
// still ran; a launch's process idles until it is stopped, and with lingers it ends only once let go, however it is asked.
async function started(t, item, { lingers = false } = {}) {
  for (const name of fs.readdirSync(home)) fs.rmSync(path.join(home, name), { recursive: true, force: true });
  const site = path.join(home, 'site');
  const data = (...p) => path.join(site, 'data', ...p);
  const clone = path.join(home, 'clone');
  fs.mkdirSync(data('threads'), { recursive: true });
  fs.mkdirSync(clone);
  const git = (...args) => execFileSync('git', ['-C', clone, ...args]);
  git('init', '--quiet', '-b', 'main');
  git('-c', 'user.name=Test', '-c', 'user.email=t@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'base');
  fs.mkdirSync(path.join(home, '.claude', 'kickflip'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'kickflip', 'manifest.json'), JSON.stringify({ sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], branch: 'main', local: true, owner: { repo: clone } } } }));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(data('items.json'), JSON.stringify({ items: [{ id: 'P1', title: 'Plan me', lane: 'todo', ...item }] }));

  const runs = [];
  const children = new Map();
  let failure = null;
  let lost = null;
  const launch = async (args) => {
    if (failure) throw failure;
    if (args.resume && lost) {
      runs.push({ ...args });
      if (lost === 'throws') throw new Error('spawn failed');
      const ended = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
      await once(ended, 'exit');
      return { pid: ended.pid, sessionId: null, log: args.log };
    }
    const before = runs.at(-1);
    const child = spawn(process.execPath, ['-e', `process.on('SIGTERM', () => { if (${!lingers}) process.exit(); }); process.stdin.on('data', () => process.exit()); console.log('up'); setInterval(() => {}, 1 << 30)`], { detached: true, stdio: ['pipe', 'pipe', 'ignore'] });
    children.set(child.pid, child);
    await once(child.stdout, 'data');
    const sessionId = args.resume ?? `sess-${runs.length + 1}`;
    fs.mkdirSync(path.dirname(args.log), { recursive: true });
    fs.appendFileSync(args.log, JSON.stringify({ type: 'system', subtype: 'init', session_id: sessionId, cwd: args.cwd }) + '\n');
    runs.push({ ...args, pid: child.pid, besideOld: Boolean(before && pidAlive(before.pid)) });
    return { pid: child.pid, sessionId, log: args.log };
  };
  const gone = async (pid) => {
    const child = children.get(pid);
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
  };
  t.after(() => Promise.all([...children.keys()].map(gone)));
  const board = await startBoard(t, { site, launch });
  await board.settled();
  const post = async (kind, body = {}) => {
    const sent = { kind, key: 't/P1', ...(body.hold ? { for: '1h' } : {}), ...body };
    const answer = await fetch(`${board.base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sent) }).then((r) => r.json());
    assert.equal(answer.error, undefined);
  };
  const wrote = async () => { board.changed(); await board.settled(); };
  const files = () => fs.readdirSync(data('agents')).filter((n) => n.endsWith('.json') && !n.includes('@past-')).sort();
  const read = (name) => JSON.parse(fs.readFileSync(data('agents', name), 'utf8'));
  const only = () => { assert.equal(files().length, 1, 'one run, one record'); return read(files()[0]); };
  return {
    site, data, clone, board, runs, gone, post, wrote, files, read, only,
    send: async (kind, body) => { await post(kind, body); await wrote(); },
    letGo: (pid) => children.get(pid).stdin.write('go'),
    failWith: (error) => { failure = error; },
    // From now on a resume finds no session: its process ends without naming one, or with 'throws' it can't start.
    loseSessions: (how = 'ends') => { lost = how; },
    // The newest launch's log, as Claude's would go on.
    logged: (...events) => fs.appendFileSync(runs.at(-1).log, events.map((e) => JSON.stringify(e)).join('\n') + '\n'),
    edit: (name, change) => { const record = read(name); change(record); fs.writeFileSync(data('agents', name), JSON.stringify(record)); },
    thread: () => (fs.existsSync(data('threads', 't__P1.jsonl')) ? fs.readFileSync(data('threads', 't__P1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []),
  };
}
const turn = (at, context, text) => ({ type: 'assistant', timestamp: new Date(at).toISOString(), message: { content: [{ type: 'text', text }], usage: { input_tokens: context, output_tokens: 9 } } });
// The second launch carried on the first's session, as the same agent and run. was is the record before it stopped.
function resumedSame(b, was, { cause, words }) {
  const [first, again] = b.runs;
  assert.equal(b.runs.length, 2);
  assert.equal(again.resume, 'sess-1', 'its own session');
  for (const fact of ['kind', 'model', 'effort', 'role', 'cwd']) assert.equal(again[fact], first[fact], fact);
  assert.deepEqual(again.deny, first.deny, 'its own refusals');
  assert.notEqual(again.role, 'builder');
  assert.match(again.prompt, words);
  assert.match(again.prompt, /First read what is new[^]*its thread[^]*never post it again/);
  const record = b.only();
  assert.deepEqual([record.started, record.done, record.pause, record.hold_stopped, record.session.id], [was.started, undefined, undefined, undefined, 'sess-1']);
  assert.deepEqual(record.pauses.map((p) => [p.cause, p.log, p.paused <= p.resumed]), [[cause, path.basename(first.log), true]]);
  assert.equal(b.thread().filter((m) => m.line === 'planner-resumed' && m.run === was.started).length, 1);
}

for (const [name, { item, says }] of Object.entries(KINDS)) {
  test(`${name}: Resume after a Hold carries on in its own session, as the same run`, async (t) => {
    const b = await started(t, item);
    const was = b.only();
    assert.match(b.runs[0].prompt, says);
    await b.send('card-hold', { hold: true });
    assert.equal(pidAlive(b.runs[0].pid), false, 'the Hold stops it');
    assert.deepEqual([b.runs.length, Boolean(b.only().done), b.only().pause.cause], [1, true, 'held']);
    await b.wrote();
    assert.equal(b.runs.length, 1, 'nothing launches while it is held');
    await b.send('card-hold', { hold: false });
    resumedSame(b, was, { cause: 'held', words: /the owner blocked the task, and has unblocked it/ });
  });

  test(`${name}: the usage limit's stop resumes at the reset, and no sooner`, async (t) => {
    const b = await started(t, item);
    const was = b.only();
    const resetsAt = Math.floor(new Date(Date.now() + HOUR).getTime() / 1000);
    b.logged({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt } }, { type: 'result', is_error: true, result: 'Limit reached' });
    await b.gone(b.runs[0].pid);
    await b.wrote();
    assert.deepEqual([b.runs.length, b.only().pause.cause, Date.parse(b.only().pause.until) / 1000], [1, 'usage', resetsAt]);
    b.edit(b.files()[0], (record) => { record.pause.until = new Date(Date.now() - 1000).toISOString(); });
    await b.wrote();
    resumedSame(b, was, { cause: 'usage', words: /usage limit stopped you, and has reset/ });
  });

  test(`${name}: one whose process vanished resumes at once, and a second time ends as a failure`, async (t) => {
    const b = await started(t, item);
    const was = b.only();
    await b.gone(b.runs[0].pid);
    await b.wrote();
    resumedSame(b, was, { cause: 'gone', words: /your process ended before you were done/ });
    await b.gone(b.runs[1].pid);
    await b.wrote();
    assert.deepEqual([b.runs.length, Boolean(b.only().done), b.only().pause], [2, true, undefined]);
    assert.equal(b.thread().filter((m) => m.line === 'planner-ended').length, 1);
  });

  test(`${name}: past the cap with an old last turn, a fresh agent starts from the brief with the handoff`, async (t) => {
    const b = await started(t, item);
    const [file] = b.files();
    const was = b.only();
    b.logged(turn(Date.now() - 2 * HOUR, CONTEXT_CAP + 1, 'Two questions are up.'));
    await b.send('card-hold', { hold: true });
    await b.send('card-hold', { hold: false });
    assert.equal(b.runs.length, 2);
    const fresh = b.runs[1];
    assert.deepEqual([fresh.resume, fresh.role, fresh.deny, fresh.model], [undefined, b.runs[0].role, b.runs[0].deny, b.runs[0].model]);
    assert.match(fresh.prompt, says);
    const words = `${fresh.system ?? ''}\n${fresh.prompt}`;
    assert.match(words, /Handoff: an earlier session of this run[^]*never post it again[^]*as unblocked\.[^]*The old session's last message:\nTwo questions are up\./);
    assert.doesNotMatch(words, /Commits on the branch|Diff stat/);
    assert.equal(b.thread().filter((m) => m.line === 'fresh-agent').length, 1);
    const open = b.files().map(b.read).filter((r) => !r.done);
    assert.equal(open.length, 1);
    assert.notEqual(open[0].started, was.started, 'a run of its own');
    if (b.files().length === 2) assert.equal(b.read(file).pause, undefined, 'the stopped one resumes no more');
    await b.wrote();
    assert.equal(b.runs.length, 2);
  });
}

// [How long a session can be and still resume is a hub setting](../docs/adr/2026-12-30-1905-how-long-a-session-can-be-and-still-resume-is-a-hub-setting.md)
test("a planner's fresh agent names the Resume agents up to its session ran past, in its handoff and on the thread", async (t) => {
  const b = await started(t, KINDS.grill.item);
  await setResumeUpTo(100);
  b.logged(turn(Date.now() - 2 * HOUR, 120_000, 'Two questions are up.'));
  await b.send('card-hold', { hold: true });
  await b.send('card-hold', { hold: false });
  assert.deepEqual([b.runs.length, b.runs[1].resume], [2, undefined]);
  assert.match(b.runs[1].prompt, /an earlier session of this run ran past 100k tokens of context/);
  assert.deepEqual(b.thread().filter((m) => m.line === 'fresh-agent').map((m) => m.text.match(/over \d+k/)?.[0]), ['over 100k']);
});

// [Agents have a model setting, and every run a thinking level](../docs/adr/2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md)
for (const [name, cold] of [['its own session', false], ['a fresh agent', true]]) {
  test(`a stopped run carried on by ${name} keeps the model and thinking level it started on, whatever the settings say by then`, async (t) => {
    const b = await started(t, { phase: 'discussing' });
    await setThinking('agents', 'sonnet', 'high');
    const draft = path.join(home, 'draft.md');
    fs.writeFileSync(draft, 'Cover the footer.');
    await writeBrief(b.site, 't/P1', { kind: 'grill', file: draft });
    await b.wrote();
    const ran = (run) => [run.model, run.effort];
    assert.deepEqual([ran(b.runs[0]), ran(b.only())], [['sonnet', 'high'], ['sonnet', 'high']]);
    if (cold) b.logged(turn(Date.now() - 2 * HOUR, CONTEXT_CAP + 1, 'Two questions are up.'));
    await b.send('card-hold', { hold: true });
    await setAgentModel('opus');
    await setThinking('agents', 'sonnet', 'low');
    await setThinking('agents', 'opus', 'max');
    await b.send('card-hold', { hold: false });
    assert.deepEqual([b.runs.length, b.runs[1].resume, ran(b.runs[1])], [2, cold ? undefined : 'sess-1', ['sonnet', 'high']]);
    assert.deepEqual(b.files().map(b.read).filter((r) => !r.done).map(ran), [['sonnet', 'high']]);
  });
}

test('Resume while the old process is still ending starts it once, when that ends, with no minute check', async (t) => {
  const b = await started(t, KINDS.grill.item, { lingers: true });
  const was = b.only();
  await b.post('card-hold', { hold: true });
  await b.post('card-hold', { hold: false });
  assert.equal(pidAlive(b.runs[0].pid), true, 'the taps answer while it still ends');
  assert.equal(b.runs.length, 1);
  b.letGo(b.runs[0].pid);
  await b.board.settled();
  assert.deepEqual([b.runs.length, b.runs[1].besideOld], [2, false]);
  resumedSame(b, was, { cause: 'held', words: /unblocked/ });
});

test('a stopped planner whose task is Done resumes no more', async (t) => {
  const b = await started(t, KINDS.reader.item);
  await b.send('card-hold', { hold: true });
  await b.send('card-done');
  assert.equal(b.only().pause, undefined);
  await b.send('card-reopen');
  await b.wrote();
  assert.equal(b.runs.length, 1);
});

test('agent stop ends a paused planner, whose request goes back to the orchestrator', async (t) => {
  const b = await started(t, KINDS.grill.item);
  await b.send('card-hold', { hold: true });
  const { done } = b.only();
  const { lines } = await stopAgent(b.site, 't/P1');
  assert.match(lines[0], /grill stopped/);
  assert.deepEqual([b.only().done, b.only().pause, b.only().stopped.run], [done, undefined, 'grill']);
  await b.send('card-hold', { hold: false });
  assert.equal(b.runs.length, 1);
});

test('a Start on the task ends its stopped planner for good', async (t) => {
  const b = await started(t, KINDS.grill.item);
  await b.send('card-hold', { hold: true });
  await stageImplement(b.site, 't/P1', {}, 'tap');
  assert.equal(b.only().pause, undefined);
  await b.send('card-hold', { hold: false });
  assert.ok(b.runs.every((r) => r.resume === undefined));
});

test("a resume that can't launch is given up with its line, and leaves nothing due", async (t) => {
  const b = await started(t, KINDS.grill.item);
  await b.send('card-hold', { hold: true });
  b.failWith(Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }));
  await b.send('card-hold', { hold: false });
  await b.wrote();
  assert.deepEqual([Boolean(b.only().done), b.only().pause, b.thread().filter((m) => m.line === 'planner-failed').length], [true, undefined, 1]);
});

test('a brief written after the stop starts a fresh round of its own, and the stopped run resumes once that one ends', async (t) => {
  const b = await started(t, KINDS.reader.item);
  await b.send('card-hold', { hold: true });
  const draft = path.join(home, 'draft.md');
  fs.writeFileSync(draft, 'Draw the second one.');
  await writeBrief(b.site, 't/P1', { kind: 'reader', file: draft });
  await b.wrote();
  await b.send('card-hold', { hold: false });
  assert.deepEqual(b.runs.map((r) => r.resume), [undefined, undefined]);
  assert.match(b.runs[1].prompt, /Draw the second one\./);
  b.logged({ type: 'result', is_error: false, result: 'Drawn.' });
  await b.gone(b.runs[1].pid);
  await b.wrote();
  assert.deepEqual(b.runs.map((r) => r.resume), [undefined, undefined, 'sess-1']);
});

const agent = (more = {}) => ({ name: 'main', kind: 'grill', started: AT, done: AT, pause: { cause: 'held', paused: AT }, ...more });
test('a stopped planner is due once its pause runs out, nothing blocks it by the owner and no other run is in its place', () => {
  const now = Date.parse(AT) + HOUR;
  const due = (agents, more = {}) => resumesDue([{ key: 't/P1', kind: 'work', lane: 'todo', storedPhase: 'discussing', ownerBlock: null, agents, ...more }], now).map((d) => d.name);
  const limited = (at) => ({ pause: { cause: 'usage', paused: AT, until: new Date(at).toISOString() } });
  assert.deepEqual(due([agent()]), ['main']);
  assert.deepEqual(due([agent({ pause: undefined })]), []);
  assert.deepEqual([due([agent(limited(now + 1))]), due([agent(limited(now))])], [[], ['main']]);
  assert.deepEqual(due([agent()], { ownerBlock: { until: null } }), []);
  assert.deepEqual(due([agent()], { lane: 'done' }), []);
  for (const more of [{ storedPhase: 'staging' }, { storedPhase: 'ready' }, { lane: 'progress' }]) {
    assert.deepEqual(due([agent()], more), [], 'the work of Todo is over');
    assert.deepEqual(due([agent({ name: 'grill-1', beside: true })], more), ['grill-1'], 'one beside the work goes on');
  }
  assert.deepEqual(due([agent({ name: 'reader-1', kind: 'reader', beside: true }), agent({ name: 'reader-2', kind: 'reader', beside: true })]), ['reader-1'], 'one of a queue at a time');
  assert.deepEqual(due([agent(), { name: 'x', kind: 'prototype', started: AT, done: null }]), []);
});

test("a paused page reader keeps the owner's Visual request, blocked or not, and one that ended gives it back", () => {
  const wait = (more) => visualWait({ key: 't/P1', lane: 'todo', briefs: [], visualRequests: [{ id: 'e1', at: AT, readers: [AT] }], agents: [agent({ kind: 'reader', page: AT, ...more })] });
  assert.equal(wait(), null);
  assert.equal(wait({ pause: undefined }).kind, 'visual');
});

test('carryOn resumes a session unless it is past the cap with an old last turn, for a build and a planner alike', () => {
  assert.deepEqual(carryOn(null, { model: 'opus' }), { resume: false, model: 'opus' });
  assert.deepEqual(carryOn({ id: 's', log: 'none.log' }, { model: 'opus' }), { resume: true });
});

// [A new brief can resume an earlier agent of its kind](../docs/adr/2026-12-30-1845-a-new-brief-can-resume-an-earlier-agent-of-its-kind.md)
const newest = (b) => b.files().map(b.read).sort((x, y) => x.started.localeCompare(y.started)).at(-1);
const agentOf = (b, started) => { const name = b.files().find((f) => b.read(f).started === started); return name.slice(0, -'.json'.length).split('@')[1] ?? 'main'; };
// The newest run hands back a page or a report, and ends clean, its last turn at `at` with context tokens read.
async function endRun(b, { page = false, at = Date.now(), context = 50_000 } = {}) {
  const run = newest(b);
  await asActor({ role: 'planner', run: { key: 't/P1', agent: agentOf(b, run.started), label: 'Planner' } }, async () => {
    if (!page) return postReport(b.site, 't/P1', 'The code settles it.');
    const file = path.join(home, 'page.html');
    fs.writeFileSync(file, '<!doctype html><title>x</title><p>Drawn.</p>');
    return addVisual(b.site, 't/P1', { file, title: 'How it folds' });
  });
  b.logged(turn(at, context, 'Done.'), { type: 'result', is_error: false, result: 'Done.' });
  await b.gone(b.runs.at(-1).pid);
  await b.wrote();
  assert.ok(newest(b).done, 'it ended');
  return newest(b);
}
const briefAgain = (b, kind, flags = {}, words = 'Now the phone.') => {
  const file = path.join(home, 'again.md');
  fs.writeFileSync(file, words);
  return asActor(ORCHESTRATOR, () => writeBrief(b.site, 't/P1', { kind, file, ...flags }));
};
const refused = (words) => (e) => { assert.ok(e instanceof BoardError, e.stack); for (const w of [words].flat()) assert.match(e.message, w); return true; };
const kindIn = (name) => (name === 'grill' || name === 'prototype' ? name : 'reader');

for (const [name, { item }] of Object.entries(KINDS)) {
  const kind = kindIn(name);
  test(`${name}: a new brief must choose the run that ended or a fresh agent, and one that chooses the run resumes its session as a round of its own`, async (t) => {
    const b = await started(t, item);
    const was = await endRun(b, { page: name === 'page reader' });
    const gave = name === 'page reader' ? /handed back the page "How it folds" \(visuals\/P1\/how-it-folds\.html\)/ : /handed back a report/;
    await assert.rejects(briefAgain(b, kind), refused([new RegExp(was.started), /--resume/, /--fresh/, gave]));
    assert.equal(b.thread().some((m) => m.kind === 'command' && m.ts > was.done), false, 'a refused brief writes nothing');
    await briefAgain(b, kind, { resume: was.started });
    await b.wrote();
    assert.equal(b.runs.length, 2);
    const [first, again] = b.runs;
    assert.equal(again.resume, 'sess-1');
    for (const fact of ['kind', 'model', 'effort', 'role', 'cwd']) assert.equal(again[fact], first[fact], fact);
    assert.deepEqual(again.deny, first.deny);
    assert.notEqual(again.log, first.log);
    assert.match(again.prompt, /Now the phone\.[^]*Files may have changed since you last read them/);
    if (name === 'page reader') assert.match(again.prompt, /You made visuals\/P1\/how-it-folds\.html\. Where the brief changes one, change that page[^]*"replaces":"<page>"/);
    const round = newest(b);
    assert.notEqual(round.started, was.started);
    assert.deepEqual([round.done, round.session.id, round.brief.brief.resume.run], [undefined, 'sess-1', was.started]);
    if (name !== 'skill') assert.match(again.prompt, agentOf(b, round.started) === 'main' ? /its commands take no agent/ : new RegExp(`its commands take agent ${agentOf(b, round.started)}`));
    assert.deepEqual(b.thread().filter((m) => m.line?.startsWith('round-')).map((m) => [m.line, m.run]), [['round-resumed', round.started]]);

    // Its own run ended, the session is offered once, and either of its runs names it.
    const second = await endRun(b);
    await assert.rejects(briefAgain(b, kind), refused(new RegExp(`To resume: ${second.started}, [^;]*$`)));
    await briefAgain(b, kind, { resume: was.started });
    await b.wrote();
    assert.equal(b.runs[2].resume, 'sess-1');
    await endRun(b);
    await briefAgain(b, kind, { fresh: true }, 'Something else.');
    await b.wrote();
    assert.deepEqual([b.runs.length, b.runs[3].resume, newest(b).brief.brief.fresh], [4, undefined, true]);
    assert.equal(b.thread().filter((m) => m.line?.startsWith('round-')).length, 2, 'a fresh agent chosen has no line of it');
  });
}

test('a run past the cap, one whose log is gone, one still running and one paused are not offered, and with none a brief chooses nothing', async (t) => {
  const b = await started(t, KINDS.reader.item);
  const records = () => Object.fromEntries(b.files().map((f) => [f.split('@')[1]?.slice(0, -5) ?? 'main', b.read(f)]));
  assert.deepEqual(resumableRuns(records(), 'reader'), [], 'it still runs');
  await endRun(b, { at: Date.now() - 2 * HOUR, context: CONTEXT_CAP + 1 });
  assert.deepEqual(resumableRuns(records(), 'reader'), [], 'past the cap');
  await setResumeUpTo(175);
  assert.equal(resumableRuns(records(), 'reader').length, 1, 'under a raised Resume agents up to');
  await setResumeUpTo(150);
  fs.appendFileSync(b.runs[0].log, JSON.stringify(turn(Date.now(), 1000, 'Small.')) + '\n');
  assert.equal(resumableRuns(records(), 'reader').length, 1);
  assert.deepEqual(resumableRuns(records(), 'grill'), [], 'of another kind');
  const [name, record] = Object.entries(records())[0];
  assert.deepEqual(resumableRuns({ [name]: { ...record, pause: { cause: 'held', paused: AT } } }, 'reader'), []);
  fs.rmSync(b.runs[0].log);
  assert.deepEqual(resumableRuns(records(), 'reader'), [], 'its log is gone');
  await briefAgain(b, 'reader');
  await b.wrote();
  assert.deepEqual([b.runs.length, b.runs[1].resume, newest(b).brief.brief.resume, newest(b).brief.brief.fresh], [2, undefined, undefined, undefined]);
});

test("a task's own earlier run is offered once a later one has taken its record, with the model and level it ran on", async (t) => {
  const b = await started(t, KINDS.grill.item);
  const grill = await endRun(b);
  await briefAgain(b, 'prototype');
  await b.wrote();
  await endRun(b);
  await assert.rejects(briefAgain(b, 'grill'), refused(new RegExp(grill.started)));
  await setThinking('agents', grill.model, grill.effort === 'high' ? 'low' : 'high');
  await setAgentModel(grill.model === 'opus' ? 'sonnet' : 'opus');
  await briefAgain(b, 'grill', { resume: grill.started });
  await b.wrote();
  assert.deepEqual([b.runs[2].resume, b.runs[2].model, b.runs[2].effort], ['sess-1', grill.model, grill.effort]);
});

for (const [how, before] of Object.entries({
  'its session is gone': (b) => b.loseSessions(),
  "its resume can't start": (b) => b.loseSessions('throws'),
  'it has passed the cap by then': (b) => fs.appendFileSync(b.runs[0].log, JSON.stringify(turn(Date.now() - 2 * HOUR, CONTEXT_CAP + 1, 'Big.')) + '\n'),
})) {
  test(`a picked run that can't resume at the launch, as ${how}, gets a fresh agent from the same brief, and the thread says so`, async (t) => {
    const b = await started(t, KINDS.reader.item);
    const was = await endRun(b);
    await briefAgain(b, 'reader', { resume: was.started });
    before(b);
    await b.wrote();
    const fresh = b.runs.at(-1);
    assert.equal(fresh.resume, undefined);
    assert.match(fresh.prompt, /You are the headless reader[^]*Now the phone\./);
    const open = b.files().map(b.read).filter((r) => !r.done);
    assert.equal(open.length, 1);
    assert.deepEqual(b.thread().filter((m) => m.line?.startsWith('round-')).map((m) => [m.line, m.run]), [['round-fresh', open[0].started]]);
  });
}

test('a resumed prototype is told the pages it made, the one a question of its asks about too, and to post the next version', async (t) => {
  const b = await started(t, KINDS.prototype.item);
  const { lines } = await addPrototype(b.site, { topic: 'menu', title: 'The menu', card: 't/P1', options: ['A:Left', 'B:Right'] });
  for (const line of lines.filter((l) => l.startsWith('option '))) {
    const file = line.replace(/^option \S+ /, '');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'export function render(stage) {}');
  }
  const was = newest(b);
  await asActor({ role: 'planner', run: { key: 't/P1', agent: 'main', label: 'Planner' } }, () => addQuestions(b.site, { id: 'menu-place', topic: 'item:t/P1', question: 'Where should the menu sit?', url: 'prototype-menu.html?q=menu-place', options: [{ id: 'A', label: 'Left' }, { id: 'B', label: 'Right' }] }));
  await endRun(b, { page: true });
  await assert.rejects(briefAgain(b, 'prototype'), refused(/handed back 1 question \(.*\) and the page "How it folds"/));
  await briefAgain(b, 'prototype', { resume: was.started });
  await b.wrote();
  assert.match(b.runs[1].prompt, /You made prototype-menu\.html\?q=menu-place, visuals\/P1\/how-it-folds\.html\. Where the brief changes one, change that page[^\n]*one option shown with `"replaces":"<page>"`/);
});

test('a brief refuses a run that is none to resume, both choices at once, and another model for a resumed run', async (t) => {
  const b = await started(t, KINDS.grill.item);
  const was = await endRun(b);
  const other = was.model === 'opus' ? 'sonnet' : 'opus';
  await assert.rejects(briefAgain(b, 'grill', { resume: AT }), refused([/no grill .* can resume/, new RegExp(was.started)]));
  await assert.rejects(briefAgain(b, 'grill', { resume: was.started, fresh: true }), refused(/not both/));
  await assert.rejects(briefAgain(b, 'grill', { resume: was.started, model: other }), refused([/keeps its model/, /--fresh/]));
  assert.equal(b.runs.length, 1);
});

test('the wait of an owed brief lists the runs it can resume, and asks for no choice while there is none', async (t) => {
  const b = await started(t, KINDS.grill.item);
  const next = async () => (await builtBoard(b.site)).items.find((i) => i.key === 't/P1').waits.find((w) => w.kind === 'brief').next;
  const was = await endRun(b);
  await b.send('grill-more');
  assert.match(await next(), new RegExp(`with --resume <run> or --fresh.*To resume: ${was.started}, the grill on ${was.model} that ended .*, ran on "Brief for grill round 1", handed back a report`));
  fs.rmSync(b.runs[0].log);
  assert.doesNotMatch(await next(), /--resume|--fresh/);
});

test('the migration pauses the planners a block stopped and puts the queued briefs back on their tasks, once', async (t) => {
  const b = await started(t, { phase: 'discussing', held: true });
  const stopped = { label: 'Builder', kind: 'grill', model: 'opus', started: AT, done: AT, hold_stopped: true, brief: brief('grill') };
  fs.mkdirSync(b.data('agents'), { recursive: true });
  fs.writeFileSync(b.data('agents', 'P1.json'), JSON.stringify(stopped));
  fs.writeFileSync(b.data('agents', 'P1@scan.json'), JSON.stringify({ ...stopped, kind: 'helper' }));
  fs.writeFileSync(b.data('queued-planners.json'), JSON.stringify({ 't/P1#reader': { kind: 'reader', kept: brief('reader'), until: AT }, 't/P1#prototype': { kind: 'prototype' }, 't/Z9#grill': { kind: 'grill', kept: brief('grill') } }));
  const migrate = () => MIGRATIONS.find((m) => m.id === 'stopped-planners').run({ site: b.site });
  assert.equal((await migrate()).length, 3);
  assert.deepEqual([b.read('P1.json').pause, b.read('P1@scan.json').pause], [{ cause: 'held', at: AT, paused: AT }, undefined]);
  assert.deepEqual(JSON.parse(fs.readFileSync(b.data('queued-planners.json'), 'utf8')), { 't/P1#prototype': { kind: 'prototype' } });
  assert.deepEqual(JSON.parse(fs.readFileSync(b.data('items.json'), 'utf8')).items[0].briefs, [brief('reader')]);
  assert.deepEqual(await migrate(), []);
});
