// [Any session reads the boards and files through the hub's MCP endpoint](../docs/adr/2026-12-08-1638-any-session-reads-the-boards-and-files-through-the-hubs-mcp-endpoint.md)
// The hub's MCP endpoint, POST /_hub/mcp, for a Claude session no board launched: `kickflip attach` registers it at user
// scope as HUB_MCP_NAME, apart from the `kickflip` server a launched session carries. One JSON-RPC message or a batch
// in, the answers out as JSON, with no session and no stream, as a board's own endpoint (board/mcp.mjs).
// - Reads: each board's reader tools (board/mcp-tools.mjs ROLES.reader) taking the board's route, and every board's
//   resources, each passed to that board's server as its reader role, which acts as an external session.
// - boards lists the routes; file hands words to the hub's router (router.mjs), which picks the board as for any
//   request naming none, from {via: 'external', by: 'External session'}.
// - tickets_subscribe, tickets_unsubscribe, tickets_list, tickets_show and ticket_comment: the session's Linear and
//   GitHub issue subscriptions, a ticket's history in its feed, and its one write, a comment (tickets/subscriptions.mjs).
// Nothing here takes a wait, checks in, lands, answers or writes on a task.
import { ROLES, TOOLS } from '../board/mcp-tools.mjs';
import { VERSIONS } from '../board/mcp.mjs';
import { queueRequest } from './router.mjs';
import { commentAs, showTicket, subscribe, subscriptionsOf, subscriptionWords, unsubscribe } from '../tickets/subscriptions.mjs';

const refuse = (message) => { throw Object.assign(new Error(message), { status: 400 }); };

export const HUB_MCP_NAME = 'kickflip-hub';
export const EXTERNAL_FROM = { via: 'external', by: 'External session' };
const FORWARD_TIMEOUT = 60_000;

const ROUTE = { type: 'string', description: "the board's route, from boards" };
const closed = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

// Each reader tool as the board has it, with the board's route first.
const READS = Object.fromEntries(ROLES.reader.map((name) => {
  const { description, input } = TOOLS[name];
  return [name, { description, inputSchema: closed({ route: ROUTE, ...input.properties }, ['route', ...input.required]), read: true }];
}));
const OWN = {
  boards: { description: "Lists this hub's boards as \"<route>: <title>\": the routes the other tools and the resources' addresses take.", inputSchema: closed({}), read: true },
  file: {
    description: "Files a new task from its words. The hub's router picks the board, as for any request naming none, and the Hub page's Routed section shows where and why; the task reads as an external session's, never the owner's.",
    inputSchema: closed({ text: { type: 'string', description: 'what the task asks for, in plain words' } }, ['text']),
    read: false,
  },
};
// [Any session subscribes to a Linear project or ticket](../docs/adr/2026-12-09-0130-any-session-subscribes-to-a-linear-project-or-ticket.md)
// The ticket subscription tools (tickets/subscriptions.mjs), each naming the calling session by its Claude session id,
// since a call here carries none.
const SESSION = { type: 'string', description: 'your Claude session id: $CLAUDE_CODE_SESSION_ID in your Bash' };
const TARGET = {
  ticket: { type: 'string', description: 'a Linear ticket, such as ENG-12, or a GitHub issue, such as owner/repo#12' },
  team: { type: 'string', description: "a Linear team's key, such as ENG, with project" },
  project: { type: 'string', description: "a project of team, by its name: its new tickets and every comment on its tickets" },
  repo: { type: 'string', description: 'a GitHub repo, such as owner/repo: its new issues and every comment on its issues, not its PRs' },
};
// [GitHub issues join the ticket feed](../docs/adr/2026-12-09-0152-github-issues-join-the-ticket-feed.md): a GitHub
// target needs no Linear key. → Linear's client for target, else null
const linearFor = (target, linear) => (target.repo !== undefined || String(target.ticket ?? '').includes('#') ? null : linear());
const TICKET_TOOLS = {
  tickets_subscribe: {
    description: "Follows a Linear ticket or a team's project, or a GitHub repo or issue, for this session: every new comment on it, and a project's or repo's new tickets, reach your feed, which `kickflip tickets read` prints and a background `kickflip tickets wait` waits on. Lists what you follow.",
    inputSchema: closed({ session: SESSION, ...TARGET }, ['session']), read: false,
    run: async ({ session, ...target }, linear, github) => followed(await subscribe(session, target, { linear: linearFor(target, linear), github })),
  },
  tickets_unsubscribe: {
    description: 'Stops following a Linear ticket or project, or a GitHub repo or issue, named as subscribe named it. Lists what you still follow.',
    inputSchema: closed({ session: SESSION, ...TARGET }, ['session']), read: false,
    run: async ({ session, ...target }) => followed(await unsubscribe(session, target)),
  },
  tickets_list: {
    description: 'Lists the Linear tickets and projects and the GitHub repos and issues this session follows.',
    inputSchema: closed({ session: SESSION }, ['session']), read: true,
    run: async ({ session }) => followed(subscriptionsOf(session)),
  },
  // [The ticket feed carries state, assignee and title changes](../docs/adr/2026-12-09-0224-the-ticket-feed-carries-state-assignee-and-title-changes.md)
  tickets_show: {
    description: "Shows a Linear ticket or GitHub issue as it is now, its title, state and assignee, then its history in your feed, oldest first: each comment, new ticket and change of state, assignee or title you heard on it. Marks nothing read.",
    inputSchema: closed({ session: SESSION, ticket: TARGET.ticket }, ['session', 'ticket']), read: true,
    run: async ({ session, ticket }, linear, github) => showTicket(session, ticket, { linear: linearFor({ ticket }, linear), github }),
  },
  ticket_comment: {
    description: "Posts a comment on a Linear ticket or GitHub issue you follow, directly or through its project or repo: a subscribed session's only write. answers names the comment in your feed it replies to, which must name kickflip: a comment that doesn't gets no words back.",
    inputSchema: closed({
      session: SESSION, ticket: TARGET.ticket, text: { type: 'string', description: 'the comment, in markdown' },
      answers: { type: 'string', description: 'the id of the comment it replies to, from your feed' },
    }, ['session', 'ticket', 'text']), read: false,
    run: async ({ session, ...comment }, linear, github) => {
      const id = await commentAs(session, comment, { linear: linearFor(comment, linear), github });
      return `posted on ${comment.ticket.includes('#') ? comment.ticket.trim().toLowerCase() : comment.ticket.trim().toUpperCase()}: comment ${id}`;
    },
  },
};
const followed = (to) => (to.length ? `you follow ${to.map(subscriptionWords).join(', ')}` : 'you follow nothing');
const HUB_TOOLS = { ...OWN, ...TICKET_TOOLS, ...READS };

class RpcError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const said = (text, isError = false) => ({ isError, content: [{ type: 'text', text }] });

// The board at route among boards, else a refusal naming the routes there are.
function boardOf(boards, route) {
  const board = boards.find((b) => b.route === route);
  if (!board) throw new RpcError(-32602, `no board /${route}: the boards are ${boards.map((b) => b.route).join(', ') || 'none'}`);
  return board;
}

// One JSON-RPC call on board's reader role → its result, or its error as an RpcError.
async function onBoard(board, method, params) {
  let r;
  try {
    r = await fetch(`http://127.0.0.1:${board.port}/mcp/reader`, {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(FORWARD_TIMEOUT),
    });
  } catch (e) { throw new RpcError(-32603, `/${board.route} isn't answering: ${e.cause?.code || e.message}`); }
  if (!r.ok) throw new RpcError(-32603, `/${board.route} answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const answer = await r.json();
  if (answer.error) throw new RpcError(answer.error.code, answer.error.message);
  return answer.result;
}

async function callTool({ boards, drain, linear, github }, name, input) {
  const tool = Object.hasOwn(HUB_TOOLS, name) ? HUB_TOOLS[name] : null;
  if (!tool) throw new RpcError(-32602, `no tool ${name}: an attached session has ${Object.keys(HUB_TOOLS).join(', ')}`);
  const extra = Object.keys(input).filter((k) => !Object.hasOwn(tool.inputSchema.properties, k));
  if (extra.length) return said(`${name} takes no ${extra.join(', ')}`, true);
  const missing = tool.inputSchema.required.filter((k) => input[k] === undefined);
  if (missing.length) return said(`${name} needs ${missing.join(', ')}`, true);
  if (tool.run) {
    try { return said(await tool.run(input, () => linear() || refuse("the hub has no working Linear key: add it in Hub › Integrations › Linear"), github)); } catch (e) {
      if (e.status) return said(e.message, true);
      throw e;
    }
  }
  if (name === 'boards') return said(boards().map((b) => `${b.route}: ${b.title}`).join('\n') || 'no boards');
  if (name === 'file') {
    const text = typeof input.text === 'string' ? input.text.trim() : '';
    if (!text) return said('file needs the words of the task, as text', true);
    await queueRequest({ text, from: EXTERNAL_FROM });
    drain();
    return said("handed to the hub's router, which is filing it now on the board it fits; the Hub page's Routed section shows where");
  }
  const { route, ...rest } = input;
  let board;
  try { board = boardOf(boards(), route); } catch (e) { return said(e.message, true); }
  return onBoard(board, 'tools/call', { name, arguments: rest });
}

// A resource's address kickflip://<route>/… → its board's route.
const routeOf = (uri) => /^kickflip:\/\/([^/]+)\//.exec(uri || '')?.[1];

const METHODS = {
  initialize: (hub, p) => ({
    protocolVersion: VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : VERSIONS[0],
    capabilities: { tools: {}, resources: {} },
    serverInfo: { name: HUB_MCP_NAME, version: '1' },
    instructions: "This host's kickflip boards, read-only: boards lists them, and each read takes the board's route. A task is the resource kickflip://<route>/<file>/<id>, its thread and notes at /thread and /notes; a board's orchestrator's waits are kickflip://<route>/waits. file files a new task through the hub's router, which picks its board. Nothing here works a board. tickets_subscribe follows a Linear ticket or project, or a GitHub repo or issue, for your session (the kickflip-tickets skill says how to hear it: a background `kickflip tickets wait`), and ticket_comment is your one write to either.",
  }),
  ping: () => ({}),
  'tools/list': () => ({ tools: Object.entries(HUB_TOOLS).map(([name, { description, inputSchema, read }]) => ({ name, description, inputSchema, annotations: { readOnlyHint: read } })) }),
  'tools/call': (hub, { name, arguments: input = {} }) => callTool(hub, name, input),
  // Each board's list in turn; a board that doesn't answer lists nothing rather than hiding the rest.
  'resources/list': async ({ boards }) => ({
    resources: (await Promise.all(boards().map((b) => onBoard(b, 'resources/list', {}).then((r) => r.resources, () => [])))).flat(),
  }),
  'resources/templates/list': () => ({
    resourceTemplates: [
      { uriTemplate: 'kickflip://{route}/{file}/{id}', name: 'task', description: "A task: its title, lane, phase, tags, ticket, Next and links, and its parts' addresses", mimeType: 'application/json' },
      { uriTemplate: 'kickflip://{route}/{file}/{id}/thread', name: 'task thread', mimeType: 'text/plain' },
      { uriTemplate: 'kickflip://{route}/{file}/{id}/notes', name: 'task notes', mimeType: 'text/markdown' },
      { uriTemplate: 'kickflip://{route}/waits', name: 'waits', description: "Every wait open on the board's orchestrator", mimeType: 'text/plain' },
    ],
  }),
  'resources/read': ({ boards }, { uri }) => onBoard(boardOf(boards(), routeOf(uri)), 'resources/read', { uri }),
};

async function answerOne(hub, message) {
  if (message?.id === undefined) return null;
  const reply = (body) => ({ jsonrpc: '2.0', id: message.id, ...body });
  const method = Object.hasOwn(METHODS, message.method) ? METHODS[message.method] : null;
  if (!method) return reply({ error: { code: -32601, message: `no method ${message.method}` } });
  try { return reply({ result: await method(hub, message.params || {}) }); } catch (e) {
    if (e instanceof RpcError) return reply({ error: { code: e.code, message: e.message } });
    return reply({ error: { code: -32603, message: e.message } });
  }
}

// body: the parsed request, one message or a batch. hub: {boards: () => the boards (boards.mjs listBoards), drain: runs
// the router now, linear: () => a Linear client over Hub's key (tickets/linear.mjs savedClient), or null while it
// doesn't work, github: the GitHub issue reads and comment, hub/pr-report.mjs githubIssues unless given}. → the answer to send, or null when it was only notifications.
export async function answerHubMcp(body, hub) {
  if (!Array.isArray(body)) return answerOne(hub, body);
  const answers = (await Promise.all(body.map((m) => answerOne(hub, m)))).filter(Boolean);
  return answers.length ? answers : null;
}
