// [A block with text asks when it ends, and one without just unblocks](../docs/adr/2026-12-30-1700-a-block-with-text-asks-when-it-ends.md)
// A task's block, beside the tasks and PRs it waits on (blockers.mjs), stored on its item as one record whoever sets it:
//   blocked_until, the words to check, if any;
//   block_time, when it ends, or with words when they are checked;
//   blocked_until_at, when --blocked-until or the owner's words set it: a wait open before then was left on purpose
//   (wait-owed.mjs blockKeeps);
//   block_due_at, when its time came with words still to check;
//   held, that the owner set it with their Block, and held_at, their last Block or Unblock.
// It ends once its tasks and PRs have ended and its time has come: with no words by itself (cards.mjs blockEnded), and
// with words when the orchestrator, asked to check them (checkWait), clears them.
import { fail, text } from './checks.mjs';
import { outside } from './deps.mjs';
import { timeWords } from './hub-lines.mjs';
import { timeAt } from '../hub/duration.mjs';

// How long words with neither a time nor a task to wait for go before they are checked.
const LOOK_AFTER = 4 * 3_600_000;
const FORMS = 'a length such as 3h, 2d or 1w, or a time such as 2026-11-04T09:00';

const latest = (...times) => times.filter(Boolean).map(String).sort().pop() ?? null;

// The time value names for flag, as stored; null for words that name none. A past or impossible one is refused, so a
// typo can't start a task at once.
function readTime(value, flag) {
  const now = new Date();
  const at = timeAt(now, value);
  if (!at) return null;
  if (Number.isNaN(at.getTime())) fail(`${flag} ${value} is no time: pass ${FORMS}`);
  if (at <= now) fail(`${flag} ${value} has passed; pass a later time, or --blocked-until "" to unblock the task now`);
  return at.toISOString();
}

// Whether a task of item file slug still waits on one of deps, ended being those outside the board that have ended and
// cards the built cards by key.
export const waitsOnDeps = ({ deps = [], deps_ended: ended = {} }, keyOf, cards) => deps.some((d) => (outside(d) ? !ended[d] : cards.has(keyOf(d)) && !cards.get(keyOf(d)).finished));

// Changes item's block, for the caller to write. until: the words, or the time, in place of what it had, or '' for
// neither; look: when to check its words. waits: whether it waits on a task or PR now, and waited, before this change.
// Words left with nothing to wait for get LOOK_AFTER. The owner's own block outlasts all of these: its time is never
// brought forward, and '' leaves it.
export function changeBlock(item, { until, look, waits, waited = waits }) {
  const had = Boolean(item.blocked_until);
  const words = until ? text(until, '--blocked-until') : '';
  const time = words && readTime(words, '--blocked-until');
  const owners = item.held ? item.block_time : undefined;
  if (time && look !== undefined) fail('--look says when to check words, and --blocked-until names a time here: pass one of them');
  if (until !== undefined) {
    dropWords(item);
    if (!item.held) delete item.block_time;
    if (time) item.block_time = latest(owners, time);
    else if (words) item.blocked_until = words;
    if (words) item.blocked_until_at = new Date().toISOString();
  }
  if (look !== undefined) {
    if (!item.blocked_until) fail('--look says when to check the words a task is blocked on, and this one has none: pass --blocked-until "<words>" with it');
    item.block_time = latest(owners, readTime(text(look, '--look'), '--look') ?? fail(`--look ${look} is no time: pass ${FORMS}`));
  }
  const answers = until !== undefined || look !== undefined || (waits && !waited);
  if (answers) delete item.block_due_at;
  // Setting what a check waits for next answers it, a blocker closed without landing included.
  if (answers && had) delete item.unblock_check;
  if (item.blocked_until && !item.block_time && !item.held && !waits && (answers || waited)) item.block_time = new Date(Date.now() + LOOK_AFTER).toISOString();
}
function dropWords(item) {
  for (const field of ['blocked_until', 'blocked_until_at', 'block_due_at']) delete item[field];
}

// Takes item's whole block off, the owner's included, for a task that is Done.
export function dropBlock(item) {
  dropWords(item);
  delete item.block_time;
  delete item.held;
}

// The owner's Block until hold.until, or with null their Unblock, for the caller to write. It never brings a time forward
// that was already set. hold.until is null only on a block from before each had to say what ends it
// ([a block says what ends it](../docs/adr/2026-12-24-1115-a-block-says-what-ends-it.md)).
export function setHold(item, hold) {
  if (!hold && item.held) endTime(item);
  item.held_at = new Date().toISOString();
  if (!hold) return;
  item.held = true;
  if (hold.until) item.block_time = latest(item.block_time, hold.until);
}

// Takes item's time off as it comes, or as the owner unblocks it: words left are the orchestrator's to check from now.
export function endTime(item) {
  const now = new Date().toISOString();
  delete item.held;
  delete item.block_time;
  item.held_at = now;
  if (item.blocked_until) item.block_due_at = now; else delete item.blocked_until_at;
}

// What the item's own block says, apart from the owner's: its words, or else its time as the board words it. null for
// none.
export const conditionWords = (item) => item.blocked_until || (item.block_time && !item.held ? timeWords(item.block_time) : null);
// Whether the owner's tap leaves the stored block as it is: words put on that it has already, or a clear with none to
// take off or that names another, set since the page drew it.
export function conditionStands(item, words, on) {
  const has = conditionWords(item);
  return on ? item.blocked_until === words : !has || (words !== '' && words !== has);
}

// The words a command prints for a task's own block: when it ends, or when its words are checked next.
export const blockPrinted = ({ blockText, blockTime, blockedBy }) => (blockText
  ? `blocked until ${blockText}, checked ${blockTime ? timeWords(blockTime) : blockedBy.length ? 'once nothing else blocks it' : 'now'}`
  : `blocked until ${timeWords(blockTime)}`);

// Since when built card it owes the orchestrator's check of its words, its tasks, PRs and time all over, or null. ended
// is when each blocker did.
export const checkDueAt = (it, ended) => (it.blockedUntil && it.blockText && !it.blockedBy.length && !it.ownerBlock && !it.blockTime
  ? latest(it.blockDueAt, ...ended) : null);
// The wait that asks for it, open until the words are cleared or wait for something else.
export const checkWait = (it, facts) => (facts.blockCheckAt ? { kind: 'block-check', since: facts.blockCheckAt,
  next: `${facts.unblockCheck ? `${facts.unblockCheck} closed without landing, which this task waited on: check the task still applies. Then check` : 'Check'} what it is blocked on: "${it.blockText}". If that holds, item set ${it.key} --blocked-until ""; if not yet, say when to look again with --look <3h, 2d or a time>, or what it waits for with --blocked-by; if only the owner can judge it, say so in its thread and set the next look` } : null);
