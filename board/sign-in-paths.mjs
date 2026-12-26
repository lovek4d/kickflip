// docs/adr/2026-11-18-1200-the-owner-signs-in-with-a-link-that-sets-a-device-cookie.md
// Which requests the board server (server.mjs) answers without the owner's sign-in cookie, and which events it refuses
// from anyone but the owner.
import { TAP_KINDS, SCRIPT_EVENTS } from './domain.mjs';
import { UNLOGGED_TAPS } from './unlogged-taps.mjs';
import { TAKE_BACK } from './sends.mjs';

// The paths a process on this host gets with no sign-in cookie, as `<method> <path>`: the hub's probes, needs and
// sidebar stream, the watcher's stop hook's working list (hooks-plugin/hooks/watcher-stop.mjs), and the CLI's and the
// hub's writes (files.mjs changed, ../hub/boards.mjs appendEvent).
const AGENT_PATHS = new Set(['GET /_claude/health', 'GET /_claude/needs', 'GET /_claude/running', 'GET /api/stream', 'GET /api/working', 'POST /_claude/changed', 'POST /_claude/events']);
// docs/adr/2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md: an agent session's MCP calls, by
// its role (mcp.mjs), which a process on this host posts with no cookie as it does an event.
export const MCP_PATH = /^\/mcp\/([a-z]+)$/;
// Whether a process on this host may make the request with no sign-in cookie: an agent path or an MCP call.
export const agentPath = (method, p) => AGENT_PATHS.has(`${method} ${p}`) || (method === 'POST' && MCP_PATH.test(p));
// A read of a file that may be one of the app's or the site's own, never an API's or an upload; its page, an .html,
// needs the sign-in still (the static branch refuses it).
export const fileRead = (method, p) => (method === 'GET' || method === 'HEAD') && !/^\/(api|_claude|uploads)(\/|$)/.test(p);
// The event kinds only the owner's page posts: the owner's taps on a card (domain.mjs TAP_KINDS; a thread message is
// one when it carries Reply's or Start's intent, while the hub's Slack intake posts a plain one), a script's Run
// or Decline, a recommended reply's Dismiss or Send, the Stop on tests past their time limit, answers, the reviewers Save and the take-back of any of these.
// An edit of an ask is one too, since the ask's Start covers the words the owner gave it for (go-ahead.mjs).
const OWNER_KINDS = new Set(['ask-edited', SCRIPT_EVENTS.run, SCRIPT_EVENTS.decline, ...UNLOGGED_TAPS.keys(), 'owner-answer', 'owner-answers', 'reviewers', TAKE_BACK]);
export const ownerKind = (kind, body) => OWNER_KINDS.has(kind) || (TAP_KINDS.has(kind) && (kind !== 'item-message' || Boolean(body.intent)));
