// docs/adr/2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md
// The board server's MCP endpoint: POST /mcp/<role> on the board (/<route>/mcp/<role> through the hub), one JSON-RPC
// message or a batch in, the answers out as JSON, with no session and no server-sent stream. A role's session lists
// only its tools (mcp-tools.mjs ROLES), and each call runs the command commands.mjs runCommand runs for the CLI, so a
// tool's answer is what the CLI prints. An agent's URL carries the run the board launched it as (?run=, actor.mjs
// mcpActor), so each call acts as that run ([Each thread line names who acted](../docs/adr/2026-12-07-2300-each-thread-line-names-who-acted.md)).
// A task is the resource kickflip://<route>/<file>/<id>, its thread and notes parts of it, and the orchestrator's
// waits kickflip://<route>/waits. The reader role is the hub's, for a session the board never launched (hub/mcp-hub.mjs).
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import util from 'node:util';
import { fileURLToPath } from 'node:url';
import { routeRecord } from '../hub/routes.mjs';
import * as store from './store.mjs';
import { loadItemFile } from './cards.mjs';
import { readItem } from './done-archive.mjs';
import { forceStands } from './forced.mjs';
import { LANDS, landerStopped, startLander } from './lander.mjs';
import { itemSources } from './files.mjs';
import { RENAMED, UsageError, runCommand } from './commands.mjs';
import { ROLES, TOOLS, callOf } from './mcp-tools.mjs';
import { waitsAgain } from '../bin/event-lines.mjs';
import { STAMP, asActor, stampEnv } from './actor.mjs';
import { serverStops } from './stop-scope.mjs';

export const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bin', 'board.mjs');

// The commands that own the process they run in: a run records its pid as its own, which the board reads to tell a live
// run from a dead one and a stop kills, and the build turns hold a slot for it. In the server that process would be the
// server, which never dies and must never be killed, so each runs as the CLI in a child. A finishing command, a test
// run and a turn command do too, each in a lander (inLander).
const OWN_PROCESS = new Set(['build', 'install']);

export const roles = Object.keys(ROLES);

// What a command prints with console while it runs in the server goes into its call's answer, not the server's log.
const printed = new AsyncLocalStorage();
let routed = false;
function routeConsole() {
  if (routed) return;
  routed = true;
  for (const level of ['log', 'info', 'warn', 'error']) {
    const own = console[level].bind(console);
    console[level] = (...a) => { const lines = printed.getStore(); if (lines) lines.push(util.format(...a)); else own(...a); };
  }
}

// → {ok, text}: what the command printed, and its refusal last. The command acts as the session's actor.
async function inServer(site, actor, { name, args, flags }) {
  routeConsole();
  const lines = [];
  try {
    await printed.run(lines, () => asActor(actor, async () => { lines.push(...await runCommand(name, args, flags, { site })); }));
    return { ok: true, text: lines.join('\n') };
  } catch (e) {
    if (e instanceof UsageError || e instanceof store.BoardError) return { ok: false, text: [...lines, e.message].join('\n') };
    throw e;
  }
}

// turn's args are a command of the agent's own, flags and all, so they go past --.
const argvOf = ({ name, args, flags }) => [...name.split(' '), ...(name === 'turn' ? [] : args), ...Object.entries(flags).flatMap(([k, v]) => (v === true ? [`--${k}`] : v.flatMap((one) => [`--${k}`, one]))), ...(name === 'turn' ? ['--', ...args] : [])];
// The child carries the session's launch stamp, so the CLI acts as the session's actor (actor.mjs actorFromEnv).
function inChild(route, actor, call) {
  const env = { ...process.env };
  delete env[STAMP];
  if (actor.run) Object.assign(env, stampEnv(actor.role, actor.run));
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, '--site', route, ...argvOf(call)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    child.stdout.setEncoding('utf8').on('data', (d) => { text += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { text += d; });
    child.once('error', reject);
    child.once('close', (code) => resolve({ ok: code === 0, text: text.trimEnd() || `exit ${code}` }));
  });
}

// [A land started from a tool call runs as a detached lander](../docs/adr/2026-12-10-1100-a-land-started-from-a-tool-call-runs-as-a-detached-lander.md)
// [A tool call hands off a long run before Claude cuts it off](../docs/adr/2026-12-22-1105-a-tool-call-hands-off-a-long-run-before-claude-cuts-it-off.md)
// The commands that finish a build (lander.mjs LANDS), test and turn with a command (worksIn), which take minutes, each
// run as the CLI in a lander of its own (lander.mjs startLander), which the call waits on for HANDOFF_MS at most, short of the 60 s Claude
// waits for a call: one that ends by then answers as the CLI does, and one still running runs on. The same call made
// again while its lander runs waits on that lander instead.
export const HANDOFF_MS = 45_000;
const landers = new Map();

// The wait before a call hands its lander off; unref'd, so a call its lander answered first holds nothing open. The call
// holds its lander (startLander hold) until it answers or hands off, so a call waiting on it keeps the process alive.
const handoffDue = () => new Promise((resolve) => { setTimeout(resolve, HANDOFF_MS).unref(); });

// Whether a call runs a command in a folder, test or turn, for its caller alone: it has no task in it and no event of
// its own.
const worksIn = ({ name, args }) => name === 'test' || (name === 'turn' && args.length > 0);
// The run a call joins: a finishing command's on its task, or a test's or turn's of the same inputs.
const runId = (call) => (worksIn(call) ? `${call.name} ${JSON.stringify([call.args, Object.entries(call.flags).sort()])}` : `${call.name} ${call.args[0]}`);

// → {ok, text}, as inChild's. cmd and handoff (→ a promise that settles when the call hands off) are for tests.
/** @param {{site: string, route: string, actor: any}} board @param {any} call @param {{cmd?: string[], handoff?: () => Promise<any>}} [options] */
export async function inLander({ site, route, actor }, call, { cmd, handoff = handoffDue } = {}) {
  const working = worksIn(call);
  if (call.name === 'turn' && !call.flags.dir) return { ok: false, text: 'turn needs dir, the folder its command runs in: the board server runs it, not your folder' };
  const id = runId(call);
  let run = landers.get(id);
  const joined = Boolean(run);
  if (!run) {
    run = startCallLander(site, route, actor, call, cmd);
    landers.set(id, run);
    run.ended.finally(() => landers.delete(id));
  }
  const release = run.hold();
  // A server that stops hands every call off at once, and the next one knows no run of this one's.
  let stops = false;
  const outcome = await Promise.race([run.ended, handoff().then(() => null), serverStops().then(() => { stops = true; return null; })]);
  release();
  // Such a run has no event to say which code it ran on, so an answer from a run already going says so.
  if (outcome) return working && joined ? { ok: outcome.ok, text: `${outcome.text}\nThis is the run that was already going when you called: call ${call.name} again if you changed files since it started.` } : outcome;
  run.handedOff = true;
  if (stops) return { ok: true, text: `The board is restarting; ${working ? call.name : id} runs on as its own process (log ${run.log}). ${working ? `Read the log for how it ends: ${call.flags.quiet ? 'the same benchmark is refused while it runs' : `calling ${call.name} again starts a new run`}.` : 'Its outcome arrives as its usual event and thread line.'}` };
  const tool = call.name.replace(' ', '_');
  return { ok: true, text: `${working ? call.name : id} runs on as its own process (log ${run.log}); ${working
    ? `Call ${call.name} again now with the same inputs to wait on it: it joins this run rather than starting another. A call made after the run ends starts a new one, so read the log then.`
    : `its outcome arrives as its usual event and thread line. Call ${tool} again to wait on it: it joins this run rather than starting another.`}` };
}

// A land's lander killed once its call handed it off, which leaves no outcome of its own, says so on the task's thread.
// A refusal is the land's own to report.
function startCallLander(site, route, actor, call, cmd) {
  const env = { ...process.env };
  delete env[STAMP];
  if (actor.run) Object.assign(env, stampEnv(actor.role, actor.run));
  const working = worksIn(call);
  // Its log is named for its folder; the "__" the "/" becomes marks it no agent's log.
  const key = working ? `${call.name}/${path.basename(call.flags.dir?.[0] ?? route)}` : call.args[0];
  const { log, ended, hold } = startLander(key, ['--site', route, ...argvOf(call)], { cmd, env });
  const run = { log, hold, handedOff: false, ended: null };
  run.ended = ended.then(async ({ code, signal, error }) => {
    if (error) return { ok: false, text: `the ${working ? `${call.name} run` : 'land'} couldn't start (${error.message})` };
    const text = fs.readFileSync(log, 'utf8').trimEnd();
    if (run.handedOff && signal && !working) await landerStopped(site, key, signal);
    return { ok: code === 0, text: text || (signal ? `stopped by ${signal}` : `exit ${code}`) };
  });
  return run;
}

class RpcError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const PARTS = { thread: 'text/plain', notes: 'text/markdown' };
async function readResource({ site, route, actor }, uri) {
  if (uri === `kickflip://${route}/waits`) return { mimeType: 'text/plain', text: (await asActor(actor, () => waitsAgain(site, []))).lines.join('\n') };
  const m = /^kickflip:\/\/([^/]+)\/([^/]+\/[^/]+?)(?:\/(thread|notes))?$/.exec(uri);
  if (!m || m[1] !== route) throw new RpcError(-32602, `no resource ${uri}`);
  const [, , key, part] = m;
  let item, source;
  try { ({ item, source } = await readItem(site, key)); } catch (e) {
    if (e instanceof store.BoardError) throw new RpcError(-32602, `no task ${key}`);
    throw e;
  }
  if (part === 'thread') return { mimeType: PARTS.thread, text: (await store.readThread(site, key)).join('\n') };
  if (part === 'notes') return { mimeType: PARTS.notes, text: (await store.itemNotes(source.dir, item)) ?? '' };
  const { id, title, lane, phase, tags, ticket, next, deps, related, parent, size } = item;
  return { mimeType: 'application/json', text: JSON.stringify({ key, id, title, lane, phase, tags, ticket, next, deps, related, parent, size, force_run: forceStands(item) ?? undefined, parts: Object.keys(PARTS).map((p) => `kickflip://${route}/${key}/${p}`) }) };
}

async function tasksOf(site, route) {
  const tasks = [];
  for (const { slug } of await itemSources(site)) {
    for (const { id, title } of (await loadItemFile(site, slug)).itemFile.items) tasks.push({ uri: `kickflip://${route}/${slug}/${id}`, name: `${slug}/${id} ${title}`, mimeType: 'application/json' });
  }
  return tasks;
}

const METHODS = {
  initialize: ({ route, role }, p) => ({
    protocolVersion: VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : VERSIONS[0],
    capabilities: { tools: {}, resources: {} },
    serverInfo: { name: 'kickflip', version: '1' },
    instructions: `The kickflip board /${route}'s commands as tools, the ${role}'s. Each tool is the board command of the same words (builder_progress is builder progress) and prints what the CLI prints. A task is the resource kickflip://${route}/<file>/<id>, its thread and notes at /thread and /notes; the orchestrator's waits are kickflip://${route}/waits.`,
  }),
  ping: () => ({}),
  'tools/list': ({ role }) => ({
    tools: ROLES[role].map((name) => ({ name, description: TOOLS[name].description, inputSchema: TOOLS[name].input, annotations: { readOnlyHint: TOOLS[name].read } })),
  }),
  'tools/call': async (board, { name, arguments: input = {} }) => {
    // A session lists its tools as it opens, so one from before a rename calls the old tool and has no new one.
    const now = routeRecord(RENAMED, String(name).replaceAll('_', ' '));
    if (now && ROLES[board.role].includes(now.replace(' ', '_'))) return { isError: true, content: [{ type: 'text', text: `${name} is now ${now.replace(' ', '_')}. A session that lists no such tool runs it in the shell: kickflip board --site ${board.route} ${now} ${/** @type {any} */ (input).key ?? '<file>/<id>'}` }] };
    if (!ROLES[board.role].includes(name)) throw new RpcError(-32602, `no tool ${name} for the ${board.role} role`);
    let call;
    try { call = callOf(name, input); } catch (e) {
      if (e instanceof UsageError) return { isError: true, content: [{ type: 'text', text: e.message }] };
      throw e;
    }
    const { ok, text } = LANDS.has(call.name) || worksIn(call) ? await inLander(board, call)
      : OWN_PROCESS.has(call.name) ? await inChild(board.route, board.actor, call) : await inServer(board.site, board.actor, call);
    return { isError: !ok, content: [{ type: 'text', text: text || 'done' }] };
  },
  // The reader's list holds every task in the board's item files besides, as an attached session finds them nowhere else.
  'resources/list': async ({ site, route, role }) => ({ resources: [
    { uri: `kickflip://${route}/waits`, name: 'waits', description: "Every wait open on the orchestrator, as the watcher's waits lines", mimeType: 'text/plain' },
    ...(role === 'reader' ? await tasksOf(site, route) : []),
  ] }),
  'resources/templates/list': ({ route }) => ({
    resourceTemplates: [
      { uriTemplate: `kickflip://${route}/{file}/{id}`, name: 'task', description: "A task: its title, lane, phase, tags, ticket, Next and links, and its parts' addresses", mimeType: 'application/json' },
      ...Object.entries(PARTS).map(([part, mimeType]) => ({ uriTemplate: `kickflip://${route}/{file}/{id}/${part}`, name: `task ${part}`, mimeType })),
    ],
  }),
  'resources/read': async (board, { uri }) => ({ contents: [{ uri, ...(await readResource(board, uri)) }] }),
};

// One JSON-RPC message on the board at site (route) for role → its answer, or null for a notification.
async function answerOne(board, message) {
  if (message?.id === undefined) return null;
  const reply = (body) => ({ jsonrpc: '2.0', id: message.id, ...body });
  const method = Object.hasOwn(METHODS, message.method) ? METHODS[message.method] : null;
  if (!method) return reply({ error: { code: -32601, message: `no method ${message.method}` } });
  try { return reply({ result: await method(board, message.params || {}) }); } catch (e) {
    if (e instanceof RpcError) return reply({ error: { code: e.code, message: e.message } });
    console.error(`mcp ${message.method}: ${e.stack || e}`);
    return reply({ error: { code: -32603, message: e.message } });
  }
}

// body: the parsed request, one message or a batch. → the answer to send, or null when it was only notifications.
export async function answerMcp(board, body) {
  if (!Array.isArray(body)) return answerOne(board, body);
  const answers = (await Promise.all(body.map((m) => answerOne(board, m)))).filter(Boolean);
  return answers.length ? answers : null;
}
