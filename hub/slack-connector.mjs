// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
// The hub's one way into Slack: a fresh headless `claude -p --model haiku` call, no session kept, allowed only the
// claude.ai Slack connector's tools. Each call is handed a batch, {sends, reads}, and does it all in one run:
//   sends: [{id, channel, thread_ts?, thread_of?, since?, text}] posts, in order, each text exactly as written; channel
//     is a DM (D…) or a person (U…), whose DM with the owner it posts in; thread_of names an earlier send of this batch
//     whose message it replies to; since, a Slack ts, says an earlier call was handed it then and may have posted it,
//     so a message of the owner's there since then with its text, trimmed, counts as it sent.
//     [{id, react: {channel, ts, name}}] adds a reaction.
//   reads: {asks_since: ts | null, threads: [{channel, thread_ts, after}]}: the messages naming kickflip in the owner's
//     1:1 DMs after asks_since (none when null), and each thread's replies after its ts.
// → {sent: [{id, channel, ts}], failed: [{id, error, reason?: a SLACK_FINAL word}], asks: [{channel, ts, thread_ts, user, name, text, permalink, bot?,
// before: [{name, text}]}], threads: [{channel, thread_ts, messages: [{ts, user, name, text, files?: [{name, permalink}],
// bot?}]}], unreachable?: a SLACK_UNREACHABLE word}, unreachable when the call has no working Slack tools, its sent still
// what it posted before they failed. kickflip
// writes every word that posts; Haiku only carries it to Slack and back.
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { claudeBin } from './sessions.mjs';
import { claudeEnv } from './claude-login.mjs';

// The claude.ai Slack connector's tools: every tool of the connector, and no other.
export const SLACK_TOOLS = 'mcp__claude_ai_Slack';
// Claude Code's own tools, each refused by name: --tools '' would drop the connector's tools with them.
const BUILT_IN = ['Bash', 'Edit', 'Write', 'Read', 'Glob', 'Grep', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task', 'Agent', 'TodoWrite', 'Skill'];

// docs/adr/2026-12-04-1330-slacks-row-names-why-the-connector-fails-in-fixed-words.md
// Why a call has no working Slack tools: the word it answers with → what kickflip says of it. not-found: the call has
// none; refused: Slack refuses them.
export const SLACK_UNREACHABLE = { 'not-found': 'Slack connector not found', refused: 'Slack connector refused' };

// Why a send failed when no later try can change it, as a failed send's reason: Slack has no such message, or the
// reaction is there (docs/adr/2026-12-14-0130-a-failing-slack-send-is-given-up.md).
export const SLACK_FINAL = ['message-not-found', 'already-reacted'];

const message = { type: 'object', properties: { ts: { type: 'string' }, user: { type: 'string' }, name: { type: 'string' }, text: { type: 'string' }, bot: { type: 'boolean' },
  files: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, permalink: { type: 'string' } }, required: ['name', 'permalink'] } } }, required: ['ts', 'user', 'text'] };
const ANSWER = {
  type: 'object',
  properties: {
    sent: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, channel: { type: 'string' }, ts: { type: 'string' } }, required: ['id', 'channel', 'ts'] } },
    failed: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, error: { type: 'string' }, reason: { type: 'string', enum: SLACK_FINAL } }, required: ['id', 'error'] } },
    asks: { type: 'array', items: { type: 'object', properties: { channel: { type: 'string' }, ts: { type: 'string' }, thread_ts: { type: 'string' }, user: { type: 'string' }, name: { type: 'string' },
      text: { type: 'string' }, permalink: { type: 'string' }, bot: { type: 'boolean' }, before: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, text: { type: 'string' } }, required: ['name', 'text'] } } },
    required: ['channel', 'ts', 'user', 'text', 'permalink'] } },
    threads: { type: 'array', items: { type: 'object', properties: { channel: { type: 'string' }, thread_ts: { type: 'string' }, messages: { type: 'array', items: message } }, required: ['channel', 'thread_ts', 'messages'] } },
    unreachable: { type: 'string', enum: Object.keys(SLACK_UNREACHABLE) },
  },
  required: ['sent', 'failed', 'asks', 'threads'],
};

export function slackPrompt({ sends, reads }) {
  return `You carry messages between a program and Slack, using only your Slack tools. Do exactly the steps below and then answer with the JSON asked for; add nothing of your own. If you have no Slack tools, do nothing and answer with "unreachable": "not-found"; if Slack refuses them (signed out, not connected), do nothing and answer with "unreachable": "refused"; either way, every list is empty.

1. Sends, in the order given. For each item with "text": post a Slack message whose text is exactly that text, character for character (it is Markdown, which your Slack tool reads; don't reformat, shorten or add to it), in "channel" (a DM id starting with D, or a person's user id starting with U: post in your direct message with that person). With "thread_ts", post it as a reply in that thread; with "thread_of", as a reply in the thread of the message you posted for that earlier item's id. For each item with "since" (an earlier run may have posted it and lost its answer), before posting it read the messages where it would go (that thread, or that DM) posted at or after Slack ts "since": if one posted by you has its text as Slack stores it (Slack keeps the Markdown as mrkdwn: **bold** as *bold*, [words](url) as <url|words>, a "- " line as a • bullet) once leading and trailing whitespace is trimmed, post nothing and record that message in "sent". For each item with "react": add the reaction named "name" to the message at "channel" and "ts" (a reaction already there counts as added), and do nothing else: never post a message for a "react" item, no placeholder, label or emoji. The text items are the only messages you ever post: when an item fails, such as a message you can't find, post nothing in its place. Record each item done in "sent" with its id, the channel id it went to and the message's ts (for a reaction, its message's channel and ts); record each that failed in "failed" with its id and why as "error", with "reason": "message-not-found" when Slack has no such message and "reason": "already-reacted" when Slack says the reaction is already there, and no "reason" for any other failure; skip any whose thread_of failed.
2. ${reads.asks_since ? `Search the owner's one-to-one direct messages (not group DMs or channels) for messages containing the word kickflip or the text !kf, in any case, posted after Slack ts ${reads.asks_since}. Put each in "asks": its channel id, ts, thread_ts (its thread's ts, or its own ts when it isn't a reply), user id, the user's name, text, permalink, bot: true when a bot or app posted it, and, when it is a reply, "before": the thread's earlier messages, oldest first, each {name, text}.` : 'Read no direct messages: "asks" is [].'}
3. ${reads.threads.length ? `For each thread listed under "threads", read its replies posted after "after" and put them in "threads" as {channel, thread_ts, messages}, oldest first, each message {ts, user id, the user's name, text, files: [{name, permalink}] when it has files, bot: true when a bot or app posted it}. A thread with no new replies gets "messages": [].` : 'Read no threads: "threads" is [].'}

Sends:
${JSON.stringify(sends.map(({ what: _, ...send }) => send))}

Threads:
${JSON.stringify(reads.threads)}`;
}

// The call's command line: Haiku, a JSON answer shaped by schema (ANSWER, or PEOPLE for a name search), no session
// kept, and none of the host's settings, hooks, plugins or slash commands; the claude.ai connectors still load, and
// only the Slack connector's tools may run.
/** @type {(prompt: string, schema?: object) => string[]} */
export const slackArgs = (prompt, schema = ANSWER) => ['-p', prompt, '--model', 'haiku', '--output-format', 'json', '--json-schema', JSON.stringify(schema), '--no-session-persistence',
  '--setting-sources', '', '--disable-slash-commands', '--allowedTools', SLACK_TOOLS, '--disallowedTools', ...BUILT_IN];

// One call with prompt, its answer shaped by schema. A call that fails throws. → the answer
async function slackCall(prompt, schema, timeout) {
  const { stdout } = await promisify(execFile)(claudeBin(), slackArgs(prompt, schema), { env: claudeEnv(), cwd: os.tmpdir(), timeout, maxBuffer: 8 << 20 });
  const out = JSON.parse(stdout);
  if (out.is_error) throw new Error(String(out.result || 'claude -p failed'));
  return out.structured_output ?? JSON.parse(out.result);
}

// Runs one batch through the connector. A call that fails throws, and nothing of the batch counts as sent; one that
// reaches no working Slack tools answers with its SLACK_UNREACHABLE word as unreachable, along with whatever it sent
// before its tools failed.
export async function slackConnector(batch, { timeout = 240_000 } = {}) {
  const answer = await slackCall(slackPrompt(batch), ANSWER, timeout);
  return { sent: answer.sent || [], failed: answer.failed || [], asks: answer.asks || [], threads: answer.threads || [], ...(answer.unreachable ? { unreachable: answer.unreachable } : {}) };
}

// [Each hub keeps one reviewer list that boards pick from](../docs/adr/2026-12-17-1337-each-hub-keeps-one-reviewer-list-that-boards-pick-from.md)
// Hub settings › Reviewers' Add reviewer: the workspace's people whose name matches name, found with the connector's
// user search. → {members: [{id, name, handle?}], unreachable?: a SLACK_UNREACHABLE word}
export const PEOPLE = {
  type: 'object',
  properties: {
    members: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, handle: { type: 'string' } }, required: ['id', 'name'] } },
    unreachable: { type: 'string', enum: Object.keys(SLACK_UNREACHABLE) },
  },
  required: ['members'],
};
export const peoplePrompt = (name) => `You look people up in Slack for a program, using only your Slack tools. Search the workspace's users for the name below, and answer with the JSON asked for; add nothing of your own. Put each person whose real or display name matches it in "members": their user id (starting with U or W), their full name, and their handle without the @. Leave out bots, apps and deactivated users. If no one matches, "members" is []. If you have no Slack tools, answer with "unreachable": "not-found"; if Slack refuses them (signed out, not connected), answer with "unreachable": "refused"; either way "members" is [].

Name:
${JSON.stringify(name)}`;
export async function slackPeople(name, { timeout = 120_000 } = {}) {
  const answer = await slackCall(peoplePrompt(name), PEOPLE, timeout);
  return { members: (answer.members || []).filter((m) => /^[UW][A-Z0-9]+$/.test(m.id)), ...(answer.unreachable ? { unreachable: answer.unreachable } : {}) };
}
