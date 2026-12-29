// docs/adr/2026-12-07-2300-each-thread-line-names-who-acted.md
// Who acted, as each thread line records it beside `who`: {role, run?}, role one of ROLES, and run, for an agent the
// board launched, {key, agent, label}: the card and agent its builder record names, and the run's name (Builder,
// Lander, Grill planner…). The code that writes a line reads the actor here; no caller names it.
// - A command's actor is the launch stamp its process or MCP session carries (stampEnv, mcpActor), and the orchestrator's
//   when it carries none: the orchestrator's own session is the one the board never launched.
// - The board server's own work is the board's, and a signed-in request's the owner's; the hub's, the hub's.
// - A session the board never launched, attached through the hub's MCP endpoint, is an external session, named by no
//   label ([Any session reads the boards and files through the hub's MCP endpoint](../docs/adr/2026-12-08-1638-any-session-reads-the-boards-and-files-through-the-hubs-mcp-endpoint.md)).
import { AsyncLocalStorage } from 'node:async_hooks';
import { BoardError } from './checks.mjs';

export const ROLES = ['owner', 'orchestrator', 'builder', 'planner', 'visual', 'reading', 'reviewer', 'skill', 'board', 'hub', 'external'];
export const OWNER = { role: 'owner' };
export const ORCHESTRATOR = { role: 'orchestrator' };
export const BOARD = { role: 'board' };
export const HUB = { role: 'hub' };
export const EXTERNAL = { role: 'external' };
// The roles a launched agent runs as: its MCP tools' role (mcp-tools.mjs ROLES) but the orchestrator's, and
// reviewer, a past kind's still running when its board updated.
const AGENT_ROLES = ['builder', 'planner', 'visual', 'reading', 'reviewer', 'skill'];

const scope = new AsyncLocalStorage();
let processActor = BOARD;
// The actor of everything this process does outside an asActor scope: the board server's is the board's (the default),
// the hub's the hub's.
export const actAs = (actor) => { processActor = actor; };
// Runs fn with actor as the actor of every line it writes, the async work it starts included.
export const asActor = (actor, fn) => scope.run(actor, fn);
export const actorNow = () => scope.getStore() ?? processActor;

// The environment variable a launched agent's processes carry, the run as JSON {role, run, site?}.
export const STAMP = 'KICKFLIP_ACTOR';
// role: the agent's MCP tools' role; run {key, agent, label}; site: the board its run.key is on, which the usage-gate
// hook reads the task's Force run from. → the environment entries that stamp the agent.
/** @param {string} role @param {any} run @param {string} [site] */
export const stampEnv = (role, run, site) => ({ [STAMP]: JSON.stringify({ role, run, site }) });

// A stamped run as the board launched it; anything else is a hard error, never read as the orchestrator.
function agentActor(role, run, from) {
  if (!AGENT_ROLES.includes(role)) throw new BoardError(`${from} names role ${JSON.stringify(role)}, not one of ${AGENT_ROLES.join(', ')}`);
  const fine = run && typeof run === 'object' && ['key', 'agent', 'label'].every((k) => typeof run[k] === 'string' && run[k]);
  if (!fine) throw new BoardError(`${from} names no run {key, agent, label}: ${JSON.stringify(run)}`);
  return { role, run: { key: run.key, agent: run.agent, label: run.label } };
}

// The actor of a CLI command run with env: its launch stamp, or the orchestrator's with none.
export function actorFromEnv(env = process.env) {
  const stamp = env[STAMP];
  if (stamp === undefined || stamp === '') return ORCHESTRATOR;
  let parsed;
  try { parsed = JSON.parse(stamp); } catch { throw new BoardError(`${STAMP} is not JSON: ${stamp}`); }
  return agentActor(parsed?.role, parsed?.run, STAMP);
}

// The actor of a `kickflip <command>` run with env, which the owner runs by hand too: with no launch stamp, the
// orchestrator in a Claude Code session, whose shells carry CLAUDECODE, else the owner.
export const kickflipActor = (env = process.env) => (env[STAMP] || env.CLAUDECODE ? actorFromEnv(env) : OWNER);

// The actor of a call on role's tools whose MCP URL carries run, the launched run as JSON (shared/board-cli.mjs
// mcpArgs): the orchestrator's tools, or an agent's tools with no run (a session started before stamps), act as their
// role alone, and the reader's, which the hub's endpoint calls for an attached session, as an external session.
export function mcpActor(role, run) {
  if (role === 'orchestrator') return ORCHESTRATOR;
  if (role === 'reader') {
    if (run !== null && run !== undefined && run !== '') throw new BoardError('the reader role is an external session, which no run names');
    return EXTERNAL;
  }
  if (run === null || run === undefined || run === '') return { role };
  let parsed;
  try { parsed = JSON.parse(run); } catch { throw new BoardError(`the MCP run is not JSON: ${run}`); }
  return agentActor(role, parsed, 'the MCP run');
}

// The word a line's actor reads as on card key's thread, after "by": you for the owner, the role for the rest, and an
// agent's run by its name, its card's id first when it ran on another card ("T-12 lander").
export function actorWord(actor, key) {
  if (actor.role === 'owner') return 'you';
  if (actor.role === 'external') return 'external session';
  if (!actor.run) return actor.role;
  const label = actor.run.label.toLowerCase();
  return actor.run.key === key ? label : `${actor.run.key.split('/').pop()} ${label}`;
}
