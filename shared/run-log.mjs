// docs/adr/2026-12-09-1844-one-run-log-module-reads-every-agents-log.md
// An agent run's log, as agents.mjs launchAgent writes it to logsDir: every reader of one goes through here. A Claude
// run's log is stream-json, one event a line; a Codex run's is plain text, whose banner names its session. Each format
// is an adapter (ADAPTERS), which also holds the other facts the board reads about a run of its kind. The rest reads
// Claude's events, which a Codex log holds none of, so there it finds nothing.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { LOG_WORDS } from '../board/agent-kinds.mjs';

// The folder of every run log, the board servers' and scripts' logs beside them.
export const logsDir = (home = os.homedir()) => path.join(home, '.claude', 'kickflip', 'logs');

// A run's log name, <role>-<card id>-<launch time, ":" and "." as "-">.log, role its kind's log word (board/agent-kinds.mjs
// AGENT_KINDS), which AGENT_LOG matches, a past kind's too (LOG_WORDS).
export const logName = (role, id, at = new Date()) => `${role}-${id}-${at.toISOString().replace(/[:.]/g, '-')}.log`;
export const AGENT_LOG = new RegExp(`^(?:${LOG_WORDS.join('|')})-.+\\.log$`);
// The log word of a Merge tap's land (board/held-merge.mjs runHeldMerge), which is no agent's.
export const MERGE_WORD = 'merge';
// When the run whose log is name was launched, from its name (logName): ms, NaN for another name.
export function launchedAt(name) {
  const [, day, h, m, s, ms] = /(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z\.log$/.exec(name) || [];
  return day ? Date.parse(`${day}T${h}:${m}:${s}.${ms}Z`) : NaN;
}

const parse = (line) => { try { return JSON.parse(line); } catch { return null; } };

// docs/adr/2026-12-14-1700-every-claude-or-codex-branch-lives-in-the-agent-adapters.md
// Each kind of agent's adapter, the half of the seam every board module may load (agents.mjs AGENTS is its launch):
// its name, and when the usage a gate pauses it on resets, the line that names its session, a line's steps and its subagents, whether a run resumes its session, whether it has
// the board's MCP tools (else it runs the board's commands in the shell), the model it takes (null for none), whether its log ends in a result event (runFigures), and whether a usage gate (usage-gate.mjs)
// pauses it, with the pause's words, whole and in a card line's room (holdWords).
const windowWord = (window) => (window === 'five_hour' ? '5-hour' : 'weekly');
// What a start of Claude held by no login yet says (hub/claude-login.mjs neverSignedIn).
export const SIGN_IN_FIRST = "Claude isn't signed in yet. Sign in on the hub page, or run claude auth login.";
export const ADAPTERS = {
  claude: {
    name: 'Claude',
    resumes: true,
    tools: true,
    model: 'opus',
    results: true,
    // Claude's work pauses at the usage line, until the owner's Keep going covers the window, and waits for a first login.
    paused: (gate) => gate.state === 'paused' || Boolean(gate.neverSignedIn),
    resetsAt: (gate) => gate.resets_at,
    pauseWords: (gate) => (gate.neverSignedIn ? SIGN_IN_FIRST
      : `Work is paused: Claude's ${windowWord(gate.window)} usage is at ${Math.round(gate.used)}%. Resumes at ${gate.resets_at}. The owner can tap Keep going on the Hub page.`),
    holdWords: (gate) => (gate.neverSignedIn ? 'Claude isn’t signed in yet' : 'usage limit'),
    subagents: subagentsOf,
    // The init event carries the session id.
    session: (line) => { const e = parse(line); return e?.type === 'system' && e.subtype === 'init' ? e.session_id ?? null : null; },
    // A line's steps: the agent's text and tool calls, each {at, text} or {at, tool, arg}, and its subagents' starts
    // and ends (subagentEvent). A subagent's own step (parent_tool_use_id) carries lane, the id of the Agent call that
    // started it. Thinking and tool results are left out, as is a line that is not stream-json.
    steps: (line) => {
      const e = parse(line);
      if (e?.type === 'system') {
        const sub = subagentEvent(e);
        if (sub?.start) return [{ at: sub.at, lane: sub.lane, start: sub.start }];
        if (sub?.end && sub.lane) return [{ at: sub.at, lane: sub.lane, end: sub.end, ...sub.usage, ...(sub.text ? { text: sub.text } : {}) }];
        return [];
      }
      if (e?.type !== 'assistant' || !Array.isArray(e.message?.content)) return [];
      const at = e.timestamp ?? null;
      const lane = e.parent_tool_use_id ? { lane: e.parent_tool_use_id } : {};
      return e.message.content.flatMap((c) => {
        if (c.type === 'text' && c.text?.trim()) return [{ at, ...lane, text: c.text.trim() }];
        if (c.type === 'tool_use') return [{ at, ...lane, tool: toolName(c.name), arg: mainArg(c.input) }];
        return [];
      });
    },
  },
  codex: {
    // A Codex run starts anew each time, picks its own model, and pauses past its own usage line.
    name: 'Codex',
    resumes: false,
    tools: false,
    model: null,
    results: false,
    paused: (gate) => gate.codex.past,
    resetsAt: (gate) => gate.codex.resets_at,
    pauseWords: (gate) => `Codex is paused: its ${windowWord(gate.codex.window)} usage is at ${Math.round(gate.codex.used)}%, past the ${gate.pause_at}% line. Resumes at ${gate.codex.resets_at}.`,
    holdWords: () => 'usage limit',
    subagents: () => [],
    session: (line) => line.match(/^session id: (\S+)/)?.[1] ?? null,
    // Codex prints no events or times: each non-blank line but the launch's exit line is a step of text.
    steps: (line) => (line.trim() && parse(line)?.type !== EXIT ? [{ at: null, text: line.trim() }] : []),
  },
};
// The provider a record's kind names: a record written before kind became the provider holds kind opus or sonnet,
// which is kind claude with that model; any other kind is itself.
export const providerOf = (kind) => (kind === 'opus' || kind === 'sonnet' ? 'claude' : kind);
// The adapter a run of kind reads through: Codex's for a Codex build or lander, else Claude's, which every other kind
// (a planner, reviewer, helper or install run, or a record with none) runs as.
export const adapterOf = (kind) => ADAPTERS[providerOf(kind)] ?? ADAPTERS.claude;
// Whether a build of kind carries on in its session when resumed: only a provider's kind (claude, codex, a legacy opus
// or sonnet) whose adapter resumes; a planner's or helper's kind is no build to resume.
export const resumes = (kind) => Boolean(ADAPTERS[providerOf(kind)]?.resumes);

// A subagent's own event, the Agent tool's, which Claude writes as system events beside its steps (a background
// command's, task_type local_bash, is none): its start, {lane, task, at, start: its description}; its progress, {lane,
// at, usage}; its end, {lane, at, end: done | failed | stopped, usage, text: its hand-back}, a task_notification, which
// carries usage only for a subagent; or a task_updated end, {task, at, end}, by its task id. lane is the id of the Agent
// call that started it, which its steps carry as parent_tool_use_id; usage {tokens, tools, ms} its totals so far.
const ENDS = { completed: 'done', failed: 'failed', killed: 'stopped', stopped: 'stopped' };
const usageOf = (u) => ({ tokens: u.total_tokens ?? 0, tools: u.tool_uses ?? 0, ms: u.duration_ms ?? 0 });
function subagentEvent(e) {
  const at = e.written_at ?? e.timestamp ?? null;
  if (e.subtype === 'task_started' && e.task_type === 'local_agent') return { lane: e.tool_use_id, task: e.task_id, at, start: String(e.description ?? '') };
  if (e.subtype === 'task_progress' && e.usage) return { lane: e.tool_use_id, at, usage: usageOf(e.usage) };
  if (e.subtype === 'task_notification' && e.usage) return { lane: e.tool_use_id, at, end: ENDS[e.status] ?? 'stopped', usage: usageOf(e.usage), text: e.handback_report?.text?.trim() || null };
  if (e.subtype === 'task_updated' && ENDS[e.patch?.status]) return { task: e.task_id, at, end: ENDS[e.patch.status] };
  return null;
}

// The file's bytes from `from` to before `to`, or to its end where that comes first.
function bytesOf(file, from, to) {
  const buf = Buffer.alloc(to - from);
  const fd = fs.openSync(file, 'r');
  try { return buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, from)); } finally { fs.closeSync(fd); }
}

// docs/adr/2026-12-09-2046-a-runs-subagents-read-from-its-log.md
// The subagents of the Claude run whose log is file, in start order: {lane, description, at, state, tokens, tools,
// ms}. state is running until its end, then done, failed or stopped; one with no end reads stopped once over (its run
// is over), and a failed one reads retried once a later one starts under its description. tokens, tools and ms are its
// latest progress while it runs, its totals once it ends. A log only grows, so each is read from where the last read
// of it ended, kept by file while its size does not shrink; [] for a log that is gone or holds none.
const subagentReads = new Map();
const SUBAGENT_LINE = Buffer.from('"subtype":"task_');
export function subagentsOf(file, { over = false } = {}) {
  let read = subagentReads.get(file);
  let size;
  try { size = fs.statSync(file).size; } catch { subagentReads.delete(file); return []; }
  if (!read || size < read.offset) read = { offset: 0, subs: new Map(), tasks: new Map() };
  if (size > read.offset) {
    const buf = bytesOf(file, read.offset, size);
    const whole = buf.lastIndexOf(10) + 1;
    read.offset += whole;
    // Only the lines that hold SUBAGENT_LINE are made text: a log is megabytes, and few of its lines do.
    for (let hit = buf.indexOf(SUBAGENT_LINE); hit >= 0 && hit < whole;) {
      const end = buf.indexOf(10, hit);
      const e = parse(buf.subarray(buf.lastIndexOf(10, hit) + 1, end).toString('utf8'));
      hit = buf.indexOf(SUBAGENT_LINE, end);
      const sub = e?.type === 'system' ? subagentEvent(e) : null;
      if (!sub) continue;
      if (sub.start !== undefined) {
        read.subs.set(sub.lane, { lane: sub.lane, description: sub.start, at: sub.at, end: null, tokens: 0, tools: 0, ms: 0 });
        read.tasks.set(sub.task, sub.lane);
        continue;
      }
      const known = read.subs.get(sub.lane ?? read.tasks.get(sub.task));
      // Its notification's totals stand even after a task_updated that ended it first; progress after its end does not.
      if (!known || (known.end && !sub.end)) continue;
      if (sub.usage) Object.assign(known, sub.usage);
      if (sub.end) known.end ??= sub.end;
    }
  }
  subagentReads.set(file, read);
  const subs = [...read.subs.values()];
  return subs.map(({ end, ...s }, i) => {
    const retried = end === 'failed' && subs.slice(i + 1).some((later) => later.description === s.description);
    return { ...s, state: retried ? 'retried' : end ?? (over ? 'stopped' : 'running') };
  });
}

// An MCP tool's name as its server and tool, mcp__kickflip__builder_progress as "kickflip builder_progress".
const toolName = (name = '') => name.replace(/^mcp__([^_]+)__/, '$1 ');
// The argument that says what a tool call does: its command, file, pattern, address or words, else its first string.
const ARG_KEYS = ['command', 'file_path', 'notebook_path', 'path', 'pattern', 'url', 'query', 'text', 'description', 'prompt', 'skill', 'key'];
function mainArg(input) {
  if (!input || typeof input !== 'object') return '';
  const named = ARG_KEYS.find((k) => typeof input[k] === 'string' && input[k]);
  return named ? input[named] : Object.values(input).find((v) => typeof v === 'string') ?? '';
}

const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

// The session a run's log names, in any adapter's line, which a launch cut off before it recorded the id still has, else null.
export function sessionId(file) {
  const text = readText(file);
  if (text === null) return null;
  for (const line of text.split('\n')) {
    const id = Object.values(ADAPTERS).map((adapter) => adapter.session(line)).find(Boolean);
    if (id) return id;
  }
  return null;
}

// The folder a Claude run worked in, which its log's init event names, while the folder and the log are there, else null.
export function runCwd(file) {
  const init = readText(file)?.split('\n').find((l) => l.includes('"subtype":"init"'));
  const cwd = init && parse(init)?.cwd;
  return cwd && fs.existsSync(cwd) ? cwd : null;
}

// The skills a Claude run loaded, which its init event names, from its log's text or its first part: their names, or null
// while the text holds no whole init event that lists them.
export function skillsOf(text) {
  for (const line of text.split('\n')) {
    if (!line.includes('"subtype":"init"')) continue;
    const e = parse(line);
    if (e?.type === 'system' && Array.isArray(e.skills)) return e.skills;
  }
  return null;
}

// The line a launch adds to the log of a run that ended on a signal, whichever its kind (agents.mjs launchAgent).
const EXIT = 'kickflip-exit';
export function logExitSignal(file, signal) {
  // The run's last output may be a cut line, so this starts on one of its own. A log already gone stays gone.
  if (fs.existsSync(file)) fs.appendFileSync(file, `\n${JSON.stringify({ type: EXIT, signal })}\n`);
}

// Why a run whose process is gone failed, read from its log: null when its last result event is a clean one, that
// event's whole text when it is an error, and words of its own when the log has no result event (the run was killed or
// crashed, or it is a Codex run) or can't be read: "crashed" when its exit line names a signal a fault raises, else
// "ended without a result", as for a run whose launching process had gone and wrote no exit line.
export const NO_RESULT = 'its process ended without a result';
const CRASHED = 'its process crashed';
const CRASH_SIGNALS = ['SIGSEGV', 'SIGABRT', 'SIGILL', 'SIGBUS', 'SIGTRAP', 'SIGFPE'];
export function runFailure(file) {
  const text = readText(file);
  return text === null ? NO_RESULT : failureOf(text.split('\n').map(parse));
}
const failureOf = (events) => {
  const result = events.findLast((e) => e?.type === 'result');
  if (result) return result.is_error ? String(result.result || result.subtype || NO_RESULT) : null;
  return CRASH_SIGNALS.includes(events.findLast((e) => e?.type === EXIT)?.signal) ? CRASHED : NO_RESULT;
};

// [Every agent run keeps its figures for good](../docs/adr/2026-12-18-2030-every-agent-run-keeps-its-figures-for-good.md)
// What a run whose process is gone came to, read from its log: cost in USD, the sum of model_usage_since_last_result
// over its result events (total_cost_usd is the session's running total, which a resume carries on), tokens by how they
// were billed, and ms, the time it worked; each null when no result event gives it. ended is the log's last write, failure
// runFailure's words, result whether the log holds a result event, and cwd the folder the run worked in. null for a log
// that is gone.
/** @param {string} file */
export async function runFigures(file) {
  let text;
  let stat;
  try { [text, stat] = await Promise.all([fsp.readFile(file, 'utf8'), fsp.stat(file)]); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  const events = text.split('\n').filter((l) => l.includes('"type":"result"') || l.includes('"subtype":"init"') || l.includes(`"type":"${EXIT}"`)).map(parse);
  const results = events.filter((e) => e?.type === 'result');
  const used = results.map((r) => r.model_usage_since_last_result);
  const known = used.length > 0 && used.every(Boolean);
  const models = known ? used.flatMap((u) => Object.values(u)) : [];
  const sum = (list, field) => list.reduce((total, e) => total + (e[field] ?? 0), 0);
  return {
    cost: known && models.every((u) => typeof u.costUSD === 'number') ? sum(models, 'costUSD') : null,
    tokens: known ? { input: sum(models, 'inputTokens'), output: sum(models, 'outputTokens'), cache_read: sum(models, 'cacheReadInputTokens'), cache_write: sum(models, 'cacheCreationInputTokens') } : null,
    ms: results.length ? sum(results, 'duration_ms') : null,
    ended: stat.mtime.toISOString(), failure: failureOf(events), result: results.length > 0,
    cwd: events.find((e) => e?.type === 'system' && e.subtype === 'init')?.cwd ?? null,
  };
}

// A Claude session's state from its run's log: context, the tokens its last top-level turn (not a sub-agent's) read,
// input, cache read and cache write; at, that turn's time; and last, the run's last message, its result's text, else its
// last top-level text. null when the log can't be read or holds no top-level turn.
export function sessionState(file) {
  const text = readText(file);
  if (text === null) return null;
  let state = null;
  let result = null;
  for (const line of text.split('\n')) {
    const e = parse(line);
    if (e?.type === 'result') result = typeof e.result === 'string' ? e.result.trim() : null;
    if (e?.type !== 'assistant' || e.parent_tool_use_id || !e.message?.usage) continue;
    const u = e.message.usage;
    const words = (e.message.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
    state = { context: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), at: e.timestamp, last: words || state?.last || null };
  }
  return state && { ...state, last: result || state.last };
}

// The last line of file, from its end, that holds needle and that pick turns into a value, or null. It reads the last
// 256KB first, then 2MB.
export function lastMatch(file, needle, pick) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    for (const span of [256 * 1024, 2 * 1024 * 1024]) {
      const start = Math.max(0, size - span);
      const buf = Buffer.alloc(size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      const lines = buf.toString('utf8').split('\n');
      if (start > 0) lines.shift();
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i].includes(needle)) continue;
        try {
          const found = pick(JSON.parse(lines[i]));
          if (found) return found;
        } catch { /* a cut or odd line */ }
      }
      if (start === 0) break;
    }
  } catch { /* unreadable */ } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
  return null;
}

// A run's newest result event, else null.
export const lastResult = (file) => lastMatch(file, '"type":"result"', (e) => (e?.type === 'result' ? e : null));

// The newest event among lines, a buffer of whole lines, whose line holds needle and that is wanted, or null.
function newestEvent(lines, needle, wanted) {
  for (let hit = lines.lastIndexOf(needle); hit >= 0;) {
    const from = lines.lastIndexOf(10, hit) + 1;
    const e = parse(lines.toString('utf8', from, lines.indexOf(10, hit)));
    if (e && wanted(e)) return e;
    hit = from ? lines.lastIndexOf(needle, from - 1) : -1;
  }
  return null;
}

// [The logged-out check reads only what a log gained](../docs/adr/2026-12-26-0940-the-logged-out-check-reads-only-what-a-log-gained.md)
// What the log at file ends on: {failed, whether its newest result event is an error, and error, the error field of its
// newest top-level assistant event}, each left out with no such event, and both for a log that is gone or can't be read.
// Kept by file while its inode, size and modified date stay. A log that grew is read from the end of the last whole line
// read, so a line counts once its newline is written; one that got shorter or was replaced is read whole.
const endings = new Map();
export function logEnding(file) {
  try {
    const { ino, size, mtimeMs } = fs.statSync(file);
    const was = endings.get(file);
    if (was?.ino === ino && was.size === size && was.mtimeMs === mtimeMs) return was.ending;
    const grew = was?.ino === ino && size > was.size;
    const from = grew ? was.offset : 0;
    const buf = bytesOf(file, from, size);
    const lines = buf.subarray(0, buf.lastIndexOf(10) + 1);
    const result = newestEvent(lines, '"type":"result"', (e) => e.type === 'result');
    const said = newestEvent(lines, '"type":"assistant"', (e) => e.type === 'assistant' && !e.parent_tool_use_id);
    const ending = { ...(grew && was.ending), ...(result && { failed: Boolean(result.is_error) }), ...(said && { error: said.error }) };
    endings.set(file, { ino, size, mtimeMs, offset: from + lines.length, ending });
    return ending;
  } catch {
    endings.delete(file);
    return {};
  }
}

// docs/adr/2026-11-06-1249-the-pause-line-reads-every-headless-agents-usage.md
// A run's newest rate_limit_event, {written_at, rate_limit_info: {status, rateLimitType, resetsAt, unifiedWindows:
// {five_hour: {utilization 0..1, resetsAt, status}, seven_day}}}, status allowed, allowed_warning or rejected; written_at
// is when Claude Code wrote it, absent in older logs. null with none.
export const lastRateLimit = (file) => lastMatch(file, '"rate_limit_event"', (e) => (e?.type === 'rate_limit_event' && e.rate_limit_info ? e : null));

// A time a log gives, epoch seconds or ms or a date string, as ISO, else null.
export const isoOf = (v) => {
  if (v == null || v === '') return null;
  const numeric = typeof v === 'number' || /^\d+(\.\d+)?$/.test(String(v));
  const ms = numeric ? (Number(v) > 1e12 ? Number(v) : Number(v) * 1000) : Date.parse(String(v));
  return Number.isFinite(new Date(ms).getTime()) ? new Date(ms).toISOString() : null;
};

// Whether a rate_limit_info says that Claude goes on past the limit on extra usage (overage): it is in use and not itself
// refused. overageInUse stays true once the extra usage is spent too, and overageStatus then reads rejected.
export const onExtraUsage = (info) => Boolean(info.overageInUse || info.isUsingOverage) && info.overageStatus !== 'rejected';

// docs/adr/2026-12-10-1356-a-run-that-ended-well-or-ran-on-overage-isnt-a-limit-stop.md
// When a run whose log is file stopped on the limit: the reset of the window its last rate_limit_event rejected, while
// that reset is after now, else null. A rejection the run went on past on overage (onExtraUsage) isn't
// a stop, and neither is any rejection in a run whose last result is a clean one, as a run that handed back ends.
// → an ISO time or null.
export function runLimit(file, now = Date.now()) {
  const info = lastRateLimit(file)?.rate_limit_info;
  if (info?.status !== 'rejected' || onExtraUsage(info)) return null;
  const ended = lastResult(file);
  if (ended && !ended.is_error) return null;
  const rejected = Object.values(info.unifiedWindows || {}).find((w) => w?.status === 'rejected');
  const at = isoOf(rejected?.resetsAt ?? info.resetsAt);
  return at && Date.parse(at) > now ? at : null;
}

const CHUNK = 256 * 1024;
// The last n steps of the log at file before the byte `before` (a line's start; the end of the log without one) and from
// the byte `after` on (a line's start), a run of kind's (a record's kind, read through adapterOf), oldest first, read
// backward a chunk at a time so a long log costs only what is read; null when the file is gone. A line's steps come
// together, so there can be a few more than n. Each step's id is "<its line's first byte>:<its place in the line>", the
// same on every read of a log that only grows.
export async function lastSteps(file, n, kind, before = Infinity, after = 0) {
  const stepsOf = adapterOf(kind).steps;
  let handle;
  try { handle = await fsp.open(file, 'r'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  try {
    let end = Math.min((await handle.stat()).size, before);
    let rest = Buffer.alloc(0);
    const steps = [];
    while (steps.length < n && end > after) {
      const start = Math.max(after, end - CHUNK);
      const chunk = Buffer.alloc(end - start);
      await handle.read(chunk, 0, chunk.length, start);
      const text = Buffer.concat([chunk, rest]);
      end = start;
      // The chunk's first line may begin before it; it waits for the next chunk, unless the read starts here.
      const newline = text.indexOf(10);
      if (start > after && newline < 0) { rest = text; continue; }
      const cut = start > after ? newline + 1 : 0;
      rest = text.subarray(0, cut);
      // Lines are cut by their newline bytes, newest first, so each one's place in the file is known.
      for (let to = text.length; to > cut && steps.length < n;) {
        const from = Math.max(cut, to < 2 ? 0 : text.lastIndexOf(10, to - 2) + 1);
        steps.push(...stepsOf(text.toString('utf8', from, to)).map((step, i) => ({ id: `${start + from}:${i}`, ...step })).reverse());
        to = from;
      }
    }
    return steps.reverse();
  } finally { await handle.close(); }
}

// [What an open task shows is synced](../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
// The steps the log at file, a run of kind's, gained since the byte `from`, the end an earlier read gave: {steps, end,
// whole}, steps as lastSteps', at most the newest n; end, where this read ended, a line's start; and whole, whether steps
// are the log's latest whatever came before, as the log was replaced or gained n or more. It reads only the bytes from
// `from` on. over: the run has ended, so a last line with no newline is whole. null when the file is gone.
export async function stepsSince(file, from, n, kind, { over = false } = {}) {
  let handle;
  try { handle = await fsp.open(file, 'r'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  let end;
  try {
    end = (await handle.stat()).size;
    if (end < from) from = 0;
    for (let whole = over; !whole && end > from;) {
      const start = Math.max(from, end - CHUNK);
      const chunk = Buffer.alloc(end - start);
      await handle.read(chunk, 0, chunk.length, start);
      const newline = chunk.lastIndexOf(10);
      whole = newline >= 0;
      end = start + newline + 1;
    }
  } finally { await handle.close(); }
  const steps = await lastSteps(file, n, kind, end, from);
  return steps && { steps, end, whole: from === 0 || steps.length >= n };
}

// The last bytes of the log at file from its first whole line: {buffer, start: where in the file it begins, size,
// written: when the file was last written, in ms}, null when the file is gone. from: a line's start, where they begin
// instead if no more than bytes follow it. before: a line's start, where they end instead of at the log's end.
/** @param {string} file @param {number} [bytes] @param {{from?: number | null, before?: number}} [options] */
export async function tailOf(file, bytes = 256 * 1024, { from = null, before = Infinity } = {}) {
  let handle;
  try { handle = await fsp.open(file, 'r'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  try {
    const { size, mtimeMs } = await handle.stat();
    // Whole ms, as Date.now gives, so a write is never later than a now read after it.
    const written = Math.floor(mtimeMs);
    const end = Math.min(size, before);
    const carries = from !== null && from <= end && end - from <= bytes;
    const first = carries ? from : Math.max(0, end - bytes);
    const buffer = Buffer.alloc(end - first);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, first);
    const read = buffer.subarray(0, bytesRead);
    const cut = first && !carries ? read.indexOf(10) + 1 : 0;
    return { buffer: read.subarray(cut), start: first + cut, size, written };
  } finally { await handle.close(); }
}

// Where in its file the last line of a tail of it (tailOf) begins, whole or not: the end of the log when it ends in a
// newline.
export const lastLineOf = ({ buffer, start }) => start + buffer.lastIndexOf(10) + 1;

// The end of the log at file as the log sheet shows it (GET /api/log): {text, start: where in the file it begins, line:
// where its last line does (lastLineOf), size}, null when the file is gone. options as tailOf's.
/** @param {string} file @param {number} [bytes] @param {{from?: number | null, before?: number}} [options] */
export async function readTail(file, bytes = undefined, options = {}) {
  const tail = await tailOf(file, bytes, options);
  return tail && { text: tail.buffer.toString('utf8'), start: tail.start, line: lastLineOf(tail), size: tail.size };
}
