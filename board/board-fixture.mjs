// The setup and helpers the board-*.test.mjs files share, split from one file by command: a scratch HOME per test
// with the orch and audit boards, and helpers that run board.mjs and its sibling scripts there. home is a live
// binding, reassigned before each test.
import { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import util from 'node:util';
import { fileURLToPath } from 'node:url';
import { main } from './bin/board.mjs';
import { startFakeDevice } from '../hub/fake-device.mjs';
import { fakeLinear, linearWorld } from '../shared/test-helpers.mjs';
import { issueEditRun } from '../shared/fake-gh.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import * as store from './store.mjs';
import { shownCard } from './cards.mjs';
import { closeCard } from './close.mjs';
import { landSkipOf } from './domain.mjs';
import { finishCard } from './finish.mjs';
import { readyLand } from './ready-land.mjs';
import { builderFile, readRecord } from './runs.mjs';
import { unverifiedCalls } from './land-records.mjs';
import { STARTED, withStarts } from './started-fixture.mjs';

// A board command acts as the agent its process is stamped as (actor.mjs actorFromEnv): a test run by a launched
// builder drops the builder's own stamp, so its commands act as the orchestrator unless a test stamps them.
delete process.env.KICKFLIP_ACTOR;

export const bin = (name) => path.join(path.dirname(fileURLToPath(import.meta.url)), 'bin', name);
export let home;
export const at = (...p) => path.join(home, '.claude', ...p);
export const site = (route, ...p) => at('kickflip', 'sites', route, ...p);
export { STARTED };
export const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(Array.isArray(value?.items) ? { ...value, items: withStarts(value.items) } : value)); };
export const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
// Notes without the date the board writes on each appended section's heading.
export const unmarked = (notes) => notes.replace(/ <!-- at \d{4}-\d\d-\d\d \d\d:\d\d -->$/gm, '');
export const lines = (file) => fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
// The news the run of record, on the board at route, has yet to read (run-notes.mjs), each [from, text].
export const newsOf = ({ told }, route = 'orch') => (told ? read(site(route, 'data', 'run-notes', told)).entries : []).filter((e) => !e.read).map((e) => [e.from, e.text]);
// The launch claim the board takes when it launches the card's agent (headless.mjs launchLives), held by this test's
// process, so a build's builder start on the board at route has a launch to take up.
export const launched = (route, key, agent = 'main') => write(site(route, 'data', 'launches', encodeURIComponent(`${key}~${agent}`)), { owner: process.pid });
// Puts the card on the wave w or the audit board at Ready, as the owner's Start and the orchestrator's check leave it.
export const readied = (key) => {
  const [slug, id] = key.split('/');
  const file = slug === 'audit' ? site('audit', 'data', 'items.json') : at('waves', slug, 'wave.json');
  const stored = read(file);
  Object.assign(stored.items.find((i) => i.id === id), { phase: 'ready', ...STARTED });
  write(file, stored);
};

const pushStub =() => path.join(home, 'push-stub.mjs');
const cliEnv = (env) => {
  write(pushStub(), "import fs from 'node:fs'; fs.appendFileSync(process.env.STUB_CALLS, JSON.stringify(process.argv.slice(2)) + '\\n'); console.log(process.env.STUB_SAY || 'sent'); process.exit(Number(process.env.STUB_EXIT || 0));");
  const pushEnv = { KICKFLIP_PUSH_CMD: JSON.stringify([process.execPath, pushStub(), 'push']), STUB_CALLS: path.join(home, 'push-calls.jsonl') };
  return { HOME: home, KICKFLIP_HUB_PORT: '1', KICKFLIP_RENDER_CHECK: 'off', ...pushEnv, ...env };
};
// Each command of a test stands alone: the orchestrator's last topic is taken as answered, so a command on another card
// isn't refused for it (topic.mjs refuseLeaving). boardTurn runs commands of one turn, which keep it.
export const answered = () => {
  const sites = at('kickflip', 'sites');
  for (const route of fs.existsSync(sites) ? fs.readdirSync(sites) : []) fs.rmSync(path.join(sites, route, 'data', 'topic.json'), { force: true });
};
// Runs a script in its own node process. The board's own commands go through boardWith, in-process; this is for a command
// that reads stdin, the CLI's exit codes and usage, and the board's sibling scripts.
export function run(script, args, input, env = {}) {
  answered();
  const r = spawnSync(process.execPath, [bin(script), ...args], { env: { ...process.env, ...cliEnv(env) }, input, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
// Runs board.mjs's main in this process with the test's HOME and env, and returns what a node process of it would:
// its exit code and what it printed. A thrown error exits 1 with its stack, as node does.
export async function boardWith(args, env = {}) {
  answered();
  return boardAs(withNotes(args), env);
}
export const boardTurn = (args, env = {}) => boardAs(withNotes(args), env);
// A build's builder done refuses without the count of its judgment calls, so the done of a test of another purpose gets
// the one its record holds; the count's own tests spawn the CLI with run.
export async function withCalls(args) {
  const done = args.findIndex((a, n) => a === 'builder' && args[n + 1] === 'done');
  const site = args.indexOf('--site');
  if (done < 0 || site < 0 || !args.includes('--summary') || args.includes('--calls') || args.includes('--next')) return args;
  const record = await readRecord(await builderFile(await store.siteDir(args[site + 1]), args[done + 2], undefined, 'main'));
  return [...args, '--calls', String(unverifiedCalls(record).length)];
}
// item add refuses a task with no notes, and item triage one with no summary, so the tests that file or sort cards for
// another purpose get a stub; the refusals' own tests spawn the CLI with run, which adds nothing.
export const withNotes = (args) => {
  const at = (cmd) => args.some((a, n) => a === 'item' && args[n + 1] === cmd);
  if (at('triage')) return args.some((a) => ['--summary', '--fold-into'].includes(a)) ? args : [...args, '--summary', 'Summary.'];
  return !at('add') || args.some((a) => ['--notes', '--notes-from', '--from-ask', '--ask'].includes(a)) ? args : [...args, '--notes', 'Notes.'];
};
// The board server's land pass (land-pass.mjs launchLanders) for these tests, which run no server: a command that made
// its card's build ready to land has it landed here, by the pass's own command, unless something holds the land. What
// the land prints and its exit code follow the command's own. A done with --next leaves the card to whoever is next.
const READIES = ['builder done', 'builder verified', 'land'];
async function landPass(args) {
  if (args.includes('--next')) return 0;
  const at = args.indexOf('--site');
  const words = args.filter((a, n) => at < 0 || (n !== at && n !== at + 1));
  if (at < 0 || !READIES.some((name) => words.slice(0, name.split(' ').length).join(' ') === name)) return 0;
  const { landable } = await import('./landable.mjs');
  const here = await store.siteDir(args[at + 1]);
  for (const { key, skip } of await landable(here)) {
    if (!words.includes(key) || landSkipOf(await shownCard(here, key), skip)) continue;
    // The server's process carries no agent's stamp.
    delete process.env.KICKFLIP_ACTOR;
    return main(['--site', args[at + 1], 'land', 'run', key]);
  }
  return 0;
}
// fn run in this process with the test's HOME and env (cliEnv). → fn's answer
async function inCliEnv(env, fn) {
  const set = cliEnv(env);
  const saved = Object.fromEntries(Object.keys(set).map((k) => [k, process.env[k]]));
  Object.assign(process.env, set);
  try { return await fn(); } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}
// command, which answers its exit code, run there with what it prints kept. → {code, out, err}
const printed = (env, command) => inCliEnv(env, async () => {
  const out = [], err = [];
  const { log, error } = console;
  console.log = (...a) => out.push(util.format(...a) + '\n');
  console.error = (...a) => err.push(util.format(...a) + '\n');
  try {
    let code;
    try { code = await command(); } catch (e) { err.push(util.inspect(e) + '\n'); code = 1; }
    return { code, out: out.join(''), err: err.join('') };
  } finally { Object.assign(console, { log, error }); }
});
const boardAs = (args, env) => printed(env, async () => await main(await withCalls(args)) || landPass(args));
export const board = (...args) => boardWith(args);

// Card id's build on the orch board made ready, as its builder's done makes it (ready-land.mjs readyLand), then finished
// as the land pass finishes it (landReady) but with tests, a scripted test run, in place of the repo's own: what each
// outcome does to the task needs no runner. → {code, out, err}, as the command prints them
/** @param {{runTests: any, runOnBase?: any}} tests @param {{id?: string, env?: Record<string, string>}} [opts] */
export const finishWith = (tests, { id = 'A1', env } = {}) => printed(env, async () => {
  const text = 'Checked it.';
  try {
    await readyLand(site('orch'), `w/${id}`, { text });
    const { said, lines: after } = await finishCard(site('orch'), `w/${id}`, { text, resume: true, tests });
    for (const line of [`${id}: ${said}`, ...after]) console.log(line);
    return 0;
  } catch (e) {
    if (!(e instanceof store.BoardError)) throw e;
    console.error(e.message);
    return 1;
  }
});
// The scripted test runs a finish or a land takes, each running during first, as what happens while the tests run: one
// that passes, one that fails on the change's own account, and one whose failing files fail on main too, the same way
// or, with same false, differently.
export const passing = (during = () => {}) => ({ runTests: async () => { await during(); return { ok: true, pass: 1 }; } });
export const failing = () => ({ runTests: async () => ({ ok: false, fail: 1, failures: ['work breaks'] }) });
export const failingOnMain = (files, { same = true, during = () => {} } = {}) => {
  const signed = (failure) => Object.fromEntries(files.map((f) => [f, [failure]]));
  return {
    runTests: async () => { await during(); return { ok: false, fail: files.length, failures: files, failedFiles: files, touched: files, signatures: signed(same ? 'old' : 'new') }; },
    runOnBase: async () => ({ failedFiles: files, signatures: signed('old'), setupFiles: [] }),
  };
};
export function runAsync(script, args, env = {}) {
  answered();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin(script), ...args], { env: { ...process.env, HOME: home, KICKFLIP_HUB_PORT: '1', ...env } });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => resolve({ code, out, err }));
  });
}
export async function withDevice(fn) {
  const device = await startFakeDevice();
  write(at('kickflip', 'push', 'subs.json'), [device.subscription]);
  write(at('kickflip', 'settings.json'), { nightly: '02:00' });
  const b = (...args) => runAsync('board.mjs', args, { KICKFLIP_HUB_PORT: String(device.port) });
  try { await fn(b, device.received); } finally { await device.close(); }
}

// Both cards are Ready with the owner's Start, so a test starts a build on either (ready-gate.mjs).
/** @returns {{title: string, items: any[]}} */
export const wave = () => ({ title: 'W', items: [{ id: 'A1', title: 'feat: one', next: 'Old', phase: 'ready', ...STARTED }, { id: 'ENG-1', title: 'feat: later', created: '2026-10-22', parent: 'A1', phase: 'ready', ...STARTED }] });
export const question = (id, extra = {}) => ({ id, topic: 'item:w/A1', question: 'Keep it?', options: [{ id: 'A', label: 'Keep', recommended: true }, { id: 'B', label: 'Drop' }], ...extra });

beforeEach(() => {
  home = tempDir('board-');
  write(at('waves', 'w', 'wave.json'), wave());
  write(site('orch', 'board.json'), { title: 'Orch', items: 'waves' });
  write(site('orch', 'data', 'owner.json'), { topics: [], items: [] });
  write(site('orch', 'data', 'events.jsonl'), JSON.stringify({ id: 'e1', ts: '2026-10-23T10:00:00Z', kind: 'ask', data: {} }) + '\n');
  write(site('audit', 'board.json'), { title: 'Audit', items: 'data/items.json', slug: 'audit' });
  write(site('audit', 'data', 'items.json'), wave());
});

export async function ticketCli(t) {
  const { saveBoardSettings } = await import('./store.mjs');
  const oldHome = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome; });
  const out = [], err = [];
  t.mock.method(console, 'log', (...args) => out.push(args.join(' ')));
  t.mock.method(console, 'error', (...args) => err.push(args.join(' ')));
  const world = linearWorld();
  const linear = fakeLinear(world);
  write(at('kickflip', 'secrets.json'), { linear: { key: world.key, workspace: 'Acme', url_key: 'acme', viewer: world.viewer } });
  const gh = [];
  const ghAnswers = { view: { state: 'OPEN', assignees: [{ login: 'someone' }] }, login: 'love' };
  const run = async (cmd, argv) => {
    gh.push(argv);
    const repo = argv[argv.indexOf('--repo') + 1];
    const edited = issueEditRun(argv);
    if (edited) return edited;
    if (argv[0] === 'api') return { status: 0, stdout: `${ghAnswers.login}\n` };
    if (argv[1] === 'view' && argv.includes('state,assignees')) return { status: 0, stdout: JSON.stringify(ghAnswers.view) };
    if (argv[1] === 'view') return { status: 0, stdout: JSON.stringify({ number: Number(argv[2]), url: `https://github.com/${repo}/issues/${argv[2]}`, ...(ghAnswers.words || { title: `Issue ${argv[2]}`, body: '' }) }) };
    return { status: 0, stdout: `https://github.com/${repo}/issues/42\n` };
  };
  const cli = (...args) => { answered(); return main(withNotes(['--site', 'audit', ...args]), { linearFetch: linear.fetch, run }); };
  const item = (id) => read(site('audit', 'data', 'items.json')).items.find((it) => it.id === id);
  return { saveBoardSettings, main, out, err, world, linear, gh, ghAnswers, cli, item };
}

export const designPath = (topic) => site('orch', 'public', 'prototypes', topic, 'design.js');
export async function recordPrototype(topic = 'site', options = ['A:Keep', 'B:Drop'], files = true, more = []) {
  const r = await board('prototype', 'add', topic, '--site', 'orch', '--title', 'Site', ...options.flatMap((o) => ['--option', o]), ...more);
  assert.equal(r.code, 0, r.err);
  if (files) write(designPath(topic), 'export function render(stage) {}');
}
export const addPrototypeQuestion = (url = 'prototype-site.html?q=q1', extra = {}) => {
  write(path.join(home, 'q.json'), question('q1', { url, ...extra }));
  return board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'));
};
const confirmFor = (id, picked = 'A') => ({ id: `${id}-confirm`, question: 'Is this it?', url: `prototype-site.html?q=${id}-confirm`, options: [{ id: picked, label: 'Keep' }], round: 1, confirm_of: id });
export function addConfirm(id, answered) {
  const file = site('orch', 'data', 'owner.json');
  const owner = read(file);
  owner.items.push({ ...confirmFor(id), topic: owner.items.find((q) => q.id === id).topic });
  write(file, owner);
  if (answered) addEvents({ id: `answer-${id}-confirm`, ts: '2026-10-23T12:00:00Z', kind: 'owner-answer', data: { id: `${id}-confirm`, choice: 'A' } });
}
export const prototypeRefusal = (result, line) => {
  assert.deepEqual(result, { code: 1, out: '', err: line + '\n' });
  assert.deepEqual(read(site('orch', 'data', 'owner.json')).items, []);
};

export const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
export const commit = (dir, file, text, subject = `change ${file}`) => { write(path.join(dir, file), text); git(dir, 'add', '-A'); git(dir, 'commit', '--quiet', '-m', subject); };
// dir's stub .kickflip/test, running body: by default it passes, opting the repo's lands out of tests
// (docs/adr/2026-11-21-2310-a-land-runs-its-repos-own-test-script.md); the next commit takes it.
export const stubTests = (dir, body = 'echo "no tests here"') => {
  write(path.join(dir, '.kickflip', 'test'), `#!/bin/sh\n${body}\n`);
  fs.chmodSync(path.join(dir, '.kickflip', 'test'), 0o755);
};
// A test of the change's own in dir, own.test.mjs, that runs the shell lines of body and passes when they do, for a
// repo with no test script (scratchRepo nodeTests); the next commit takes it.
export const ownTest = (dir, body) => write(path.join(dir, 'own.test.mjs'), `import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
test('own', () => promisify(execFile)('/bin/sh', ['-c', ${JSON.stringify(body)}]));
`);
// The scratch repo's one base commit, with the stub test script and with none (nodeTests), each made once per test file
// and copied into each test that asks for it.
const baseRepos = {};
function makeBaseRepo(nodeTests) {
  const repo = path.join(tempDir('board-repo-'), 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '--quiet', '-b', 'main');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'user.email', 'test@example.com');
  // docs/adr/2026-11-16-1930-test-repos-run-no-background-git-maintenance.md: a commit otherwise starts a detached
  // git maintenance whose objects/maintenance.lock a copy of the repo can list and then miss.
  git(repo, 'config', 'maintenance.auto', 'false');
  write(path.join(repo, 'hub', 'hub.mjs'), "import { a } from '../shared/lib.mjs';\n");
  write(path.join(repo, 'shared', 'lib.mjs'), 'export const a = 1;\n');
  write(path.join(repo, 'shared', 'notes.md'), 'a\n');
  write(path.join(repo, 'board', 'server.mjs'), '1\n');
  write(path.join(repo, 'ok.test.mjs'), "import test from 'node:test';\ntest('ok', () => {});\n");
  if (!nodeTests) stubTests(repo);
  git(repo, 'add', '-A');
  git(repo, 'commit', '--quiet', '-m', 'base');
  return repo;
}
// [Each land behaviour is tested at one seam](../docs/adr/2026-12-22-0620-each-land-behaviour-is-tested-at-one-seam.md)
// The orch board's repo. Its lands run the stub test script, which passes at once; a test about the node test runner
// itself passes nodeTests, for a repo with no script.
export function scratchRepo({ nodeTests = false } = {}) {
  const repo = path.join(home, 'repo');
  fs.cpSync(baseRepos[String(nodeTests)] ??= makeBaseRepo(nodeTests), repo, { recursive: true });
  write(at('kickflip', 'manifest.json'), { sites: {
    orch: { dir: site('orch'), port: 1, cmd: ['node', '/x/board/server.mjs'] },
    audit: { dir: site('audit'), port: 2, cmd: ['node', '/x/board/server.mjs'] },
  } });
  // A finish lands at once with Auto-merge on; heldBoard turns it off.
  write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), auto_merge: true, github_login: 'Me' });
  return repo;
}
// docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md: Auto-merge off holds a verified build for the owner's Merge.
export const heldBoard = () => write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), auto_merge: false });
// docs/adr/2026-10-29-1752-auto-merge-is-a-board-setting-off-by-default.md: Auto-merge on lets the orchestrator's merge take a PR.
export const autoMergeBoard = () => write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), auto_merge: true });
export const worktree = () => at('kickflip', 'worktrees', 'A1');
// A1's worktree when its builder started on the board at --site orch: in the board's own folder.
export const boardWorktree = () => at('kickflip', 'worktrees', 'orch', 'A1');
export const land = () => boardWith(['land', 'w/A1']);
export const branches = (repo) => git(repo, 'branch', '--format=%(refname:short)').split('\n');

// docs/adr/2026-11-04-1611-finishing-a-build-is-one-step.md
export const onOrch = (...args) => boardWith(['--site', 'orch', ...args]);
export const record = (id = 'A1') => read(at('waves', 'w', 'agents', `${id}.json`));
export const itemOf = (id = 'A1') => read(at('waves', 'w', 'wave.json')).items.find((i) => i.id === id);
export const threadOf = (id = 'A1') => lines(site('orch', 'data', 'threads', `w__${id}.jsonl`));

// A1 built and landed on the scratch repo's main by its own builder, so it is Done. → the repo
export async function landedA1() {
  const ok = async (...args) => { const r = await onOrch(...args); assert.equal(r.code, 0, r.err); };
  const repo = scratchRepo();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  launched('orch', 'w/A1');
  await ok('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), session: { id: 's1', pid: null, log: 's1.log' } });
  commit(boardWorktree(), 'shared/notes.md', 'first\n', 'feat: first\n\nRefs: A1');
  await ok('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(itemOf().lane, 'done');
  return repo;
}

// Points the store, called in process, at this test's HOME until the test ends.
export function onHome(t) {
  const old = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = old; });
}

// The poll loop of store.listAsks or store.waitHelper on the test's clock: t.mock.timers holds Date and the loop's
// setTimeout, and pass now to the call. The loop's first now() sets its deadline; each later one checks it, after the
// loop has read the files and right before it sets its timer, so checked() resolves when the loop is about to sleep
// and the test ticks from there. → {now, checked}
export function pollClock(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  let reads = 0;
  let wake = () => {};
  const now = () => {
    if (reads++) wake();
    return Date.now();
  };
  const checked = () => new Promise((resolve) => { wake = resolve; });
  return { now, checked };
}

// A shared clone of origin (the scratch repo), on a board whose repo is origin's GitHub project, or a plain git remote.
/** @param {(origin: string) => object} fields @param {{nodeTests?: boolean}} [opts] scratchRepo's */
export function remoteBoard(fields, opts) {
  const origin = scratchRepo(opts);
  const clone = path.join(home, 'clone');
  git(home, 'clone', '--quiet', origin, clone);
  // HOME is the test's own, so no global identity: without these git guesses one from the hostname, which fails on Linux.
  git(clone, 'config', 'user.name', 'Test');
  git(clone, 'config', 'user.email', 'test@example.com');
  const manifest = read(at('kickflip', 'manifest.json'));
  Object.assign(manifest.sites.orch, { branch: 'main', owner: { repo: clone }, ...fields(origin) });
  write(at('kickflip', 'manifest.json'), manifest);
  return origin;
}

// GitHub's o/site as a bare repo cloned from from, which git reaches over an ssh that runs its command here, and the hub's
// clone of it.
export function otherRepo(t, from) {
  const github = path.join(home, 'github');
  const bare = path.join(github, 'o', 'site.git');
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  git(home, 'clone', '--quiet', '--bare', from, bare);
  const ssh = path.join(home, 'ssh-here');
  fs.writeFileSync(ssh, `#!/bin/sh\ncd '${github}' && for last; do :; done && eval "$last"\n`, { mode: 0o755 });
  const before = { ...process.env };
  Object.assign(process.env, { GIT_SSH_COMMAND: ssh, GIT_SSH_VARIANT: 'simple' });
  t.after(() => { for (const name of ['GIT_SSH_COMMAND', 'GIT_SSH_VARIANT']) if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name]; });
  const clone = at('kickflip', 'repos', 'o', 'site');
  fs.mkdirSync(path.dirname(clone), { recursive: true });
  git(home, 'clone', '--quiet', 'git@github.com:o/site.git', clone);
  git(clone, 'config', 'user.name', 'Test');
  git(clone, 'config', 'user.email', 'test@example.com');
  return { bare, clone };
}

// docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md
export const tapMerge = (id = 'A1') => {
  const wave = read(at('waves', 'w', 'wave.json'));
  wave.items.find((i) => i.id === id).merge_ready.tapped = new Date().toISOString();
  write(at('waves', 'w', 'wave.json'), wave);
};

export const toolUse = (id, command, ts) => JSON.stringify({ type: 'assistant', timestamp: ts, message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } });
export const toolResult = (id, ts, content = 'ok') => JSON.stringify({ type: 'user', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });
export const stopHook = (input) => run('builder-stop-hook.mjs', [], typeof input === 'string' ? input : JSON.stringify({ hook_event_name: 'SubagentStop', agent_id: 'a1', ...input }));
export const ago = (ms) => new Date(Date.now() - ms).toISOString();

export function boardsManifest() {
  const entry = (route) => ({ dir: site(route), port: 1, cmd: [process.execPath, '/skill/board/server.mjs', site(route)] });
  write(at('kickflip', 'manifest.json'), { sites: { orch: entry('orch'), audit: entry('audit'), notes: { dir: site('notes'), port: 1, cmd: [process.execPath, 'server.mjs'] } } });
}
export const addEvents = (...events) => fs.appendFileSync(site('orch', 'data', 'events.jsonl'), events.map((e) => JSON.stringify(e) + '\n').join(''));

function reviewProbe(source) {
  const urls = Object.fromEntries(['store', 'slack-store', 'domain', 'snapshot'].map((name) => [name, new URL(`./${name}.mjs`, import.meta.url).href]));
  const script = `import * as store from ${JSON.stringify(urls.store)};
    import { readPRSlack } from ${JSON.stringify(urls['slack-store'])};
    import { buildBoard } from ${JSON.stringify(urls.domain)};
    import { outsideData, readSnapshot } from ${JSON.stringify(urls.snapshot)};
    import { linksOf } from ${JSON.stringify(new URL('../hub/boards.mjs', import.meta.url).href)};
    const site = ${JSON.stringify(site('orch'))};
    ${source}`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: { ...process.env, HOME: home } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
export const annReviewer = { name: 'Ann', slack_user: 'U1', dm: 'D1', github: 'ann' };
export const bobReviewer = { name: 'Bob', slack_user: 'U2', dm: 'D2', github: 'bob' };
// The hub's reviewer list (shared/reviewer-list.mjs) holding people, each with the id r<name lowercased>, beside the
// entries already there, and the board at route picking just them. → their ids
export function hubReviewers(route, ...people) {
  const file = at('kickflip', 'reviewers.json');
  const entries = people.map((p) => ({ id: `r${p.name.toLowerCase()}`, slack_user: '', github: '', ...p }));
  const kept = fs.existsSync(file) ? read(file).reviewers.filter((r) => !entries.some((e) => e.id === r.id)) : [];
  write(file, { reviewers: [...kept, ...entries] });
  write(site(route, 'board.json'), { ...read(site(route, 'board.json')), reviewer_picks: entries.map((e) => e.id) });
  return entries.map((e) => e.id);
}

export function reviewState() {
  return reviewProbe(`
    const itemFile = await store.readJSON(${JSON.stringify(at('waves', 'w', 'wave.json'))}, {});
    const prs = { 'o/r#7': { state: 'OPEN', isDraft: false } };
    const card = buildBoard({ ...await readSnapshot(site, await outsideData(site)), prs }).items.find((i) => i.key === 'w/A1');
    const board = { dir: site, picked: [{ id: 'rann' }, { id: 'rbob' }], files: [{slug: 'w', itemFile}], prs: [{file: 'w', id: 'A1', pr: 7, repo: 'o/r'}] };
    console.log(JSON.stringify({ card, slack: linksOf(board, { github: {prs}, listen: 'listening', faults: {} }).find((l) => l.link === 'slack') }));
  `);
}

// The hub's last call to Claude's Slack connector answered, or with failed, failed since.
export const slackAnswered = (failed) => write(at('kickflip', 'slack-call.json'), { answered_at: '2026-11-02T00:00:00Z', ...(failed ? { failed_at: '2026-11-02T00:01:00Z', error: failed } : {}) });

// What the hub reads of the orch board's Slack sends at the time now (slack-store.mjs reviewDigest or reviewDue, as
// hub/review-send.mjs calls them), in a process of its own under the scratch HOME.
export function slackOwed(read, now) {
  const script = `import * as slack from ${JSON.stringify(new URL('./slack-store.mjs', import.meta.url).href)};
    console.log(JSON.stringify(await slack.${read}(${JSON.stringify(site('orch'))}, {now: new Date(${JSON.stringify(now)})})));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

// A close the board makes itself (a land, a merge, the owner's Done, item split): no CLI flag asks for it, so the tests
// that need a closed card close it as those do (close.mjs closeCard), and get what the CLI would have printed:
// { code, out, err }. by is the cause, a land unless named; details are closeCard's, such as its text.
/** @param {string} route @param {string} key @param {Record<string, any>} [given] */
export const closeTask =(route, key, { by = 'land', options, env, ...details } = {}) => inCliEnv(env, async () => {
  try {
    const { lines } = await closeCard(site(route), key, by, details, options);
    return { code: 0, out: lines.map((l) => `${l}\n`).join(''), err: '' };
  } catch (e) {
    if (!(e instanceof store.BoardError)) throw e;
    return { code: e.exitCode ?? 1, out: '', err: `${e.message}\n` };
  }
});
