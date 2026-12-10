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
import * as store from './store.mjs';
import { appendStatus, loadItem, loadItemFile } from './cards.mjs';
import { logsDir } from '../shared/run-log.mjs';
import { itemSources } from './files.mjs';
import { UsageError, runCommand } from './commands.mjs';
import { ROLES, TOOLS, callOf } from './mcp-tools.mjs';
import { waitsAgain } from '../bin/event-lines.mjs';
import { STAMP, asActor, stampEnv } from './actor.mjs';

export const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bin', 'board.mjs');

// The commands that own the process they run in: a land and a test run record its pid as the run's, which the board
// reads to tell a live run from a dead one and a stop kills, and the build turns hold a slot for it. In the server
// that process would be the server, which never dies and must never be killed, so each runs as the CLI in a child.
const OWN_PROCESS = new Set(['builder done', 'builder verified', 'land', 'merge', 'test', 'build', 'install']);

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

const argvOf = ({ name, args, flags }) => [...name.split(' '), ...args, ...Object.entries(flags).flatMap(([k, v]) => (v === true ? [`--${k}`] : v.flatMap((one) => [`--${k}`, one])))];
// The child carries the session's launch stamp, so the CLI acts as the session's actor (actor.mjs actorFromEnv).
function inChild(route, actor, call) {
  const env = { ...process.env };
  delete env[STAMP];
  if (actor.run) Object.assign(env, stampEnv(actor.role, actor.run));
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, '--site', route, ...argvOf(call)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    child.stdout.on('data', (d) => { text += d; });
    child.stderr.on('data', (d) => { text += d; });
    child.once('error', reject);
    child.once('close', (code) => resolve({ ok: code === 0, text: text.trimEnd() || `exit ${code}` }));
  });
}

// [A land started from a tool call runs as a detached lander](../docs/adr/2026-12-10-1100-a-land-started-from-a-tool-call-runs-as-a-detached-lander.md)
// The commands that can start a land, which takes minutes (a turn's wait, the rebase, the tests it affects): run inside
// the call, the land died with it when the client's tool timeout ended the call. Each runs as the CLI in a lander of its
// own, detached with its output in a log, which the call waits on for HANDOFF_MS at most: a refusal, a hand-back or a
// quick land answers as the CLI does, and a land still running past it runs on, its outcome arriving as its usual event
// and thread line. The same command called again on the task while its lander runs waits on that lander instead.
const LANDS = new Set(['builder done', 'builder verified', 'land', 'merge']);
export const HANDOFF_MS = 60_000;
const landers = new Map();

// The wait before a call hands its lander off; unref'd, so a call its lander answered first holds nothing open.
const minute = () => new Promise((resolve) => { setTimeout(resolve, HANDOFF_MS).unref(); });

// → {ok, text}, as inChild's. cmd and handoff (→ a promise that settles when the call hands off) are for tests.
export async function inLander({ site, route, actor }, call, { cmd = [process.execPath, CLI], handoff = minute } = {}) {
  const key = call.args[0];
  const id = `${call.name} ${key}`;
  let run = landers.get(id);
  if (!run) {
    run = startLander(site, route, actor, call, cmd);
    landers.set(id, run);
    run.ended.finally(() => landers.delete(id));
  }
  const outcome = await Promise.race([run.ended, handoff().then(() => null)]);
  if (outcome) return outcome;
  run.handedOff = true;
  return { ok: true, text: `${key}'s land runs on as its own process (log ${run.log}); its outcome arrives as its usual event and thread line. Call ${call.name.replace(' ', '_')} again to wait on it: it joins this land rather than starting another.` };
}

// A lander killed once its call handed it off, which leaves no outcome of its own, says so on the task's thread. A refusal
// is the land's own to report.
function startLander(site, route, actor, call, cmd) {
  const env = { ...process.env };
  delete env[STAMP];
  if (actor.run) Object.assign(env, stampEnv(actor.role, actor.run));
  const logs = logsDir();
  fs.mkdirSync(logs, { recursive: true });
  const log = path.join(logs, `lander-${call.args[0].replace('/', '__')}-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
  const out = fs.openSync(log, 'a');
  const child = spawn(cmd[0], [...cmd.slice(1), '--site', route, ...argvOf(call)], { env, detached: true, stdio: ['ignore', out, out] });
  fs.closeSync(out);
  child.unref();
  const run = { log, handedOff: false, ended: null };
  run.ended = new Promise((resolve) => {
    child.once('error', (e) => resolve({ ok: false, text: `the land couldn't start (${e.message})` }));
    child.once('exit', async (code, signal) => {
      const text = fs.readFileSync(log, 'utf8').trimEnd();
      if (run.handedOff && signal) {
        const why = `the land's process stopped (${signal}) before it finished; finish again to land it`;
        await appendStatus(site, call.args[0], 'land-failed', { why }).catch((e) => console.error(`mcp lander ${call.args[0]}: ${e.message}`));
      }
      resolve({ ok: code === 0, text: text || (signal ? `stopped by ${signal}` : `exit ${code}`) });
    });
  });
  return run;
}

class RpcError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const PARTS = { thread: 'text/plain', notes: 'text/markdown' };
async function readResource({ site, route }, uri) {
  if (uri === `kickflip://${route}/waits`) return { mimeType: 'text/plain', text: (await waitsAgain(site, [])).lines.join('\n') };
  const m = /^kickflip:\/\/([^/]+)\/([^/]+\/[^/]+?)(?:\/(thread|notes))?$/.exec(uri);
  if (!m || m[1] !== route) throw new RpcError(-32602, `no resource ${uri}`);
  const [, , key, part] = m;
  let item;
  try { ({ item } = await loadItem(site, key)); } catch (e) {
    if (e instanceof store.BoardError) throw new RpcError(-32602, `no task ${key}`);
    throw e;
  }
  if (part === 'thread') return { mimeType: PARTS.thread, text: (await store.readThread(site, key)).join('\n') };
  if (part === 'notes') return { mimeType: PARTS.notes, text: (await store.itemNotes(path.dirname((await loadItem(site, key)).source.file), item)) ?? '' };
  const { id, title, lane, phase, tags, ticket, next, deps, related, parent, size } = item;
  return { mimeType: 'application/json', text: JSON.stringify({ key, id, title, lane, phase, tags, ticket, next, deps, related, parent, size, parts: Object.keys(PARTS).map((p) => `kickflip://${route}/${key}/${p}`) }) };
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
    if (!ROLES[board.role].includes(name)) throw new RpcError(-32602, `no tool ${name} for the ${board.role} role`);
    let call;
    try { call = callOf(name, input); } catch (e) {
      if (e instanceof UsageError) return { isError: true, content: [{ type: 'text', text: e.message }] };
      throw e;
    }
    const { ok, text } = LANDS.has(call.name) ? await inLander(board, call)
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
