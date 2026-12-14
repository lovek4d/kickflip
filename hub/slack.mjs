import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { withFileLock } from './locks.mjs';
import { readSettings } from './push.mjs';
import { readOrchestratorModel } from '../shared/hub-settings.mjs';
import { SLACK_EVERY } from './schedule.mjs';

const fields = ['self_dm', 'owner_slack_user', 'slack_domain', 'timezone'];
const fileOf = () => path.join(os.homedir(), '.claude', 'kickflip', 'slack.json');
const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; } };
const identityOf = (value) => Object.fromEntries(fields.map((key) => [key, typeof value?.[key] === 'string' ? value[key] : '']));
function save(value) {
  const file = fileOf();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
  return value;
}

export function readSlack() {
  const saved = identityOf(read(fileOf()));
  if (fields.some((key) => saved[key])) return saved;
  const bridge = identityOf(read(path.join(os.homedir(), '.claude', 'slack-bridge', 'state.json')).config);
  return fields.some((key) => bridge[key]) ? identityOf(save({ ...read(fileOf()), ...bridge })) : saved;
}

export async function setSlack(changes) {
  for (const [key, value] of Object.entries(changes)) {
    if (!fields.includes(key) || typeof value !== 'string') throw new Error(`Unknown Slack setting ${key}`);
    if (key === 'self_dm' && value && !/^D[A-Z0-9]+$/.test(value)) throw new Error('self-dm must be a DM channel id');
    if (key === 'owner_slack_user' && value && !/^U[A-Z0-9]+$/.test(value)) throw new Error('user must be a Slack user id');
    if (key === 'slack_domain' && value && !/^[a-z0-9][a-z0-9-]*$/.test(value)) throw new Error('domain must be a Slack workspace domain');
    if (key === 'timezone' && value) {
      try { new Intl.DateTimeFormat('en', { timeZone: value }); } catch { throw new Error('timezone must be an IANA timezone such as Area/City'); }
    }
  }
  return withFileLock(fileOf(), () => save({ ...read(fileOf()), ...readSlack(), ...changes }));
}

// slack.json's pr_emoji {<state kind>: emoji name}: Hub › Slack's pick of an emoji for a PR state's or task status's reaction, one set
// for every board; a kind with none takes its default (prEmojiDefault).
export const readPREmoji = () => Object.fromEntries(Object.entries(read(fileOf()).pr_emoji || {}).filter(([kind, name]) => PR_EMOJI[kind] && typeof name === 'string'));
const needEmojiName = (name) => { if (name && !/^[a-z0-9_+'-]{1,100}$/.test(name)) throw new Error('emoji must be an emoji name such as white_check_mark'); };
// Picks name, an emoji's name without colons, for kind's reaction; an empty name goes back to the default.
export async function setPREmoji(kind, name) {
  if (!PR_EMOJI[kind]) throw new Error(`Unknown PR state ${kind}`);
  needEmojiName(name);
  return withFileLock(fileOf(), () => {
    const all = read(fileOf());
    const { [kind]: _, ...picks } = all.pr_emoji || {};
    save({ ...all, pr_emoji: name ? { ...picks, [kind]: name } : picks });
  });
}

// docs/adr/2026-11-18-0434-a-prs-state-is-reactions-again-and-the-signature-is-picked.md
// slack.json's sign_off_emoji: Hub › Slack's pick of the sign-off line's emoji, SIGN_OFF_DEFAULT without one; and
// sign_off_past, every emoji picked before it, by which the hub still knows the messages it signed off with them.
export const readSignOff = () => { const name = read(fileOf()).sign_off_emoji; return typeof name === 'string' && name ? name : SIGN_OFF_DEFAULT; };
const pastSignOffs = (all) => (Array.isArray(all.sign_off_past) ? all.sign_off_past.filter((name) => typeof name === 'string') : []);
// Picks name for the sign-off; an empty name goes back to the default.
export async function setSignOff(name) {
  needEmojiName(name);
  return withFileLock(fileOf(), () => {
    const saved = read(fileOf());
    const { sign_off_emoji: was, sign_off_past: _, ...all } = saved;
    const past = [...new Set([...pastSignOffs(saved), was])].filter((e) => typeof e === 'string' && e && e !== name && !SIGNED_OFF_ALWAYS.includes(e));
    save({ ...all, ...(name ? { sign_off_emoji: name } : {}), ...(past.length ? { sign_off_past: past } : {}) });
  });
}

// now's day in the Slack timezone: its date, and open on a weekday from the review digest time to the day's end, when
// the digest is due. opensAt is the Mac's HH:MM, settings.json's `digest` (Hub settings' Review digest time) by
// default, taken on the Slack day's date and compared with now as instants.
// poll: review-digest
export function slackDay(now = new Date(), opensAt = readSettings().digest) {
  const parts = slackParts(now);
  const [h, m] = opensAt.split(':').map(Number);
  return { date: `${parts.year}-${parts.month}-${parts.day}`, open: !['Sat', 'Sun'].includes(parts.weekday) && now >= new Date(+parts.year, +parts.month - 1, +parts.day, h, m) };
}
function slackParts(now) {
  const timezone = readSlack().timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  return Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map(({ type, value }) => [type, value]));
}
// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
// ~/.claude/kickflip/slack-call.json {answered_at?, read_at?, failed_at?, error?, down_since?, pushed_at?, misses?}: how
// the hub's Slack calls go, which Hub › Integrations › Slack shows: answered_at, the last call the connector answered;
// read_at, the last that read the owner's DMs; failed_at and error, the last that failed, kept until one answers again;
// down_since, the first failure since a call answered, pushed_at, when that outage was pushed, and misses, the calls
// since then that answered unreachable: all three cleared by an answer.
const callFile = (home = os.homedir()) => path.join(home, '.claude', 'kickflip', 'slack-call.json');
// → the status above
export const slackStatus = (home) => read(callFile(home));
// Records a call: {at, read} when it answered, read when it read the DMs; {at, error, miss?} when it failed, miss when it
// counts toward the backoff. → the status.
/** @param {{ at: string, read?: boolean, error?: string, miss?: boolean }} call */
export function recordSlackCall({ at, read: readDMs, error, miss }) {
  const was = slackStatus();
  return writeCallStatus(error ? { ...was, failed_at: at, error, down_since: was.down_since || at, ...(miss ? { misses: (was.misses || 0) + 1 } : {}) }
    : { answered_at: at, ...(readDMs ? { read_at: at } : was.read_at ? { read_at: was.read_at } : {}) });
}
// [The Slack poll backs off while the connector is unreachable](../docs/adr/2026-12-14-1338-the-slack-poll-backs-off-while-the-connector-is-unreachable.md)
export const DOWN_PUSH_AFTER_MS = 10 * 60 * 1000;
const BACKOFF_AFTER = 3;
const SLOWEST_MS = 15 * 60 * 1000;
// → when the backed-off poll next calls, a time in ms, or null while it calls at the usual pace. An outage not yet
// pushed is called again no later than its push is due.
export function slackNextTry({ misses = 0, failed_at, down_since, pushed_at }) {
  if (misses < BACKOFF_AFTER) return null;
  const last = Date.parse(failed_at);
  const due = last + Math.min(SLACK_EVERY * 2 ** (misses - BACKOFF_AFTER + 1), SLOWEST_MS);
  const pushDue = Date.parse(down_since) + DOWN_PUSH_AFTER_MS;
  return !pushed_at && pushDue > last ? Math.min(due, pushDue) : due;
}
// Records that the outage in progress was pushed at `at`.
export const recordSlackPush = (at) => writeCallStatus({ ...slackStatus(), pushed_at: at });
function writeCallStatus(next) {
  fs.mkdirSync(path.dirname(callFile()), { recursive: true });
  fs.writeFileSync(callFile(), JSON.stringify(next, null, 2) + '\n');
  return next;
}

// docs/adr/2026-12-10-1300-each-slack-connector-run-logs-one-line.md
// ~/.claude/kickflip/slack-runs.jsonl, one line per connector run, the last RUNS_KEPT_MS of them: {start, ms, handed,
// done, asks, threads, outcome: ok | unreachable | error, unreachable?: its raw word, error?: why the call threw}.
// Hub › Integrations › Slack reads its last 24 hours as a failure rate.
const RUNS_KEPT_MS = 7 * 24 * 60 * 60 * 1000;
const runsFile = (home = os.homedir()) => path.join(home, '.claude', 'kickflip', 'slack-runs.jsonl');
// → the runs logged, oldest first.
export function slackRuns(home) {
  let text = '';
  try { text = fs.readFileSync(runsFile(home), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}
// Appends a run's line, dropping each line started more than RUNS_KEPT_MS before it.
export function recordSlackRun(run) {
  const after = Date.parse(run.start) - RUNS_KEPT_MS;
  const kept = [...slackRuns().filter((r) => Date.parse(r.start) >= after), run];
  const file = runsFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, kept.map((r) => JSON.stringify(r) + '\n').join(''));
  fs.renameSync(tmp, file);
}
// What Hub › Integrations › Slack shows (its row, readiness.mjs; its modal, views.mjs settingsView's slack): slackStatus,
// with the runs logged as runs.
export const slackState = (home) => ({ ...slackStatus(home), runs: slackRuns(home) });
// The runs started in the 24 hours before now (ms) as a failure rate, any outcome but ok a failure: "2 of 40 runs failed
// in 24 hours (5%)", '' with none.
export function slackFailureRate(runs = [], now) {
  const day = runs.filter((r) => now - Date.parse(r.start) < 24 * 60 * 60 * 1000);
  const failed = day.filter((r) => r.outcome !== 'ok').length;
  return day.length ? `${failed} of ${day.length} runs failed in 24 hours (${Math.round((failed / day.length) * 1000) / 10}%)` : '';
}

// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
// The hub reaches Slack only through the claude.ai Slack connector, in one headless Haiku call a minute
// (slack-connector.mjs), so it posts as the owner through Claude's app. kickflip writes every message's exact text here
// and in board/slack-store.mjs; the call posts it as written.
// docs/adr/2026-11-18-0434-a-prs-state-is-reactions-again-and-the-signature-is-picked.md
// Each PR state's and task status's reaction by default, a standard emoji; Hub › Slack's pick for it (readPREmoji) wins.
// docs/adr/2026-11-23-0010-a-slack-message-on-a-task-shows-where-it-stands-as-one-reaction.md: the statuses a Slack
// message on a task shows are STATUS_KINDS.
export const PR_EMOJI = {
  approved: { standard: 'white_check_mark' },
  merged: { standard: 'large_purple_circle' },
  closed: { standard: 'x' },
  received: { standard: 'eyes' },
  thinking: { standard: 'thinking_face' },
  waiting: { standard: 'raised_hand' },
  done: { standard: 'white_check_mark' },
};
const STATUS_KINDS = ['received', 'thinking', 'waiting', 'done'];
// Each status's reaction, {received, thinking, waiting, done} → emoji name: its pick, else its standard emoji.
export function statusEmojis() {
  const picks = readPREmoji();
  return Object.fromEntries(STATUS_KINDS.map((kind) => [kind, picks[kind] || PR_EMOJI[kind].standard]));
}
// Each PR state's reaction, {approved, merged, closed} → emoji name: its pick, else its standard emoji.
export function prEmojis() {
  const picks = readPREmoji();
  return Object.fromEntries(Object.keys(PR_EMOJI).filter((kind) => !STATUS_KINDS.includes(kind)).map((kind) => [kind, picks[kind] || PR_EMOJI[kind].standard]));
}

// The standard emoji kickflip knows the character of: Hub › Slack previews a typed name from them, and GitHub's
// signature is drawn from them.
export const STANDARD_EMOJI = [
  ['white_check_mark', '✅'], ['heavy_check_mark', '✔️'], ['large_purple_circle', '🟣'], ['x', '❌'], ['robot_face', '🤖'], ['skateboard', '🛹'], ['+1', '👍'], ['tada', '🎉'],
  ['rocket', '🚀'], ['sparkles', '✨'], ['fire', '🔥'], ['100', '💯'], ['star', '⭐'], ['eyes', '👀'], ['clap', '👏'], ['raised_hands', '🙌'],
  ['ship', '🚢'], ['checkered_flag', '🏁'], ['large_green_circle', '🟢'], ['large_blue_circle', '🔵'], ['large_orange_circle', '🟠'],
  ['red_circle', '🔴'], ['white_circle', '⚪'], ['no_entry', '⛔'], ['no_entry_sign', '🚫'], ['octagonal_sign', '🛑'], ['wastebasket', '🗑️'],
  ['lock', '🔒'], ['hourglass', '⌛'], ['heart', '❤️'], ['purple_heart', '💜'], ['green_heart', '💚'],
  ['thinking_face', '🤔'], ['raised_hand', '✋'],
].map(([name, char]) => ({ name, char }));
// docs/adr/2026-12-10-1519-the-signature-names-the-model-in-an-italic-line.md
// The signature's words: “_- written by Claude <family> <emoji>_”, whole in italics so the dash never reads as a list
// dot, the family that of Hub settings' Orchestrators model, read on each post.
const signatureLine = (emoji) => {
  const model = readOrchestratorModel();
  return `_- written by Claude ${model[0].toUpperCase()}${model.slice(1)} ${emoji}_`;
};
// The signature as GitHub and Linear show it: the picked emoji's character, the skateboard when the pick is a custom
// emoji GitHub can't show.
export const githubSignOffLine = () => signatureLine((STANDARD_EMOJI.find((e) => e.name === readSignOff()) || STANDARD_EMOJI.find((e) => e.name === SIGN_OFF_DEFAULT)).char);
export const SIGN_OFF_DEFAULT = 'skateboard';
// The last line of every message the hub posts to Slack, with the emoji picked in Hub › Slack (readSignOff).
export const signOffLine = () => signatureLine(`:${readSignOff()}:`);
// A message's text with the sign-off as its last line.
export const signedOff = (text) => (text ? `${text}\n${signOffLine()}` : signOffLine());
// The sign-off the hub used before the pick, while the workspace had it: :claude_kickflip:.
const SIGNED_OFF_ALWAYS = ['claude_kickflip'];
// Whether a message is one of ours, by the last line of its text: a sign-off with the picked emoji, one picked before
// it, or the one the hub used before the pick, followed on a message an earlier build edited by its edit time. The
// line names any Claude model, or none on a post from before the model was named (“- :emoji:”). Our posts go out as the
// owner, so the hub hears past them by this.
export function isSignedOff(text) {
  const last = String(text || '').split('\n').at(-1);
  const emoji = last.match(/^(?:_- written by Claude [A-Z][a-z]+ :([a-z0-9_+'-]+):_|- :([a-z0-9_+'-]+):)( · _updated \d\d:\d\d_)?$/)?.slice(1, 3).find(Boolean);
  return Boolean(emoji) && [...SIGNED_OFF_ALWAYS, readSignOff(), ...pastSignOffs(read(fileOf()))].includes(emoji);
}

// docs/adr/2026-11-28-1200-only-an-open-question-reaches-the-slack-requester.md
// Markdown as Slack's mrkdwn shows it: **bold** and __bold__ as *bold*, *italic* as _italic_, ~~struck~~ as ~struck~,
// [words](url) and ![words](url) as <url|words>, a heading as a bold line and a -, * or + bullet as •. Code, inline and
// fenced, stays as written, a fence's language dropped; mrkdwn already there, such as <@U1> or <url|words>, passes
// through. The orchestrator's and the router's words go through it before signedOff adds the sign-off.
export function slackMrkdwn(markdown) {
  const kept = [];
  const keep = (s) => `\u0000${kept.push(s) - 1}\u0000`;
  return String(markdown)
    .replace(/```[^\n`]*\n([\s\S]*?)```/g, (_, code) => keep(`\`\`\`\n${code}\`\`\``))
    .replace(/`[^`\n]+`/g, keep)
    .replace(/!?\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_, words, url) => `<${keep(url)}|${words}>`)
    .replace(/^#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/gm, (_, title) => `**${title.replace(/\*\*/g, '')}**`)
    .replace(/^([ \t]*)[-*+][ \t]+/gm, '$1• ')
    .replace(/\*\*(?=\S)([^\n]+?)\*\*|__(?=\S)([^\n]+?)__/g, (_, a, b) => `\u0001${a ?? b}\u0001`)
    .replace(/(^|[^*\w])\*(?=\S)([^*\n]+?)\*(?![*\w])/gm, '$1_$2_')
    .replace(/~~(?=\S)([^\n]+?)~~/g, '~$1~')
    .replace(/\u0001/g, '*')
    .replace(/\u0000(\d+)\u0000/g, (_, i) => kept[i]);
}
