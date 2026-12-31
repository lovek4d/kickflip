// docs/adr/2026-12-18-0800-one-function-writes-a-cards-blockers-and-their-lines.md
// The one writer of a card's deps, its Blocked by (setDeps), and the one writer of the lines a change of them leaves
// (announceBlockers): item set --blocked-by, the owner's pick, item add, a split's close and a New card dropped
// (rewireWaiters) all come through here, and board/blocker-lines.test.mjs fails any other write to item.deps.
import { COMMANDS, refOf } from './domain.mjs';
import { outside, parseDep } from './deps.mjs';
import { depSaid } from './outside-deps.mjs';
import { saying } from '../shared/refs.mjs';
import { BoardError, fail } from './checks.mjs';
import { dropBlock, endTime } from './blocks.mjs';
import { timeWords } from './hub-lines.mjs';
import { itemSources, readJSON } from './files.mjs';
import { editItem, tidyItem } from './edit-item.mjs';
import { builtCards } from './snapshot.mjs';
import { appendCommand, appendStatus, blockEnded, cardName, depCards, depKey, loadToChange, openKeys, parseKey, refuseCircles, shownCard } from './cards.mjs';

// docs/adr/2026-12-18-1200-a-ready-task-stays-ready-until-it-is-pulled.md
// → a "related ready: <key>" line for each open Todo task, ready or staged, that key relates to, blocks or was blocked
// by (waitedOn, which its close cleared): their briefs may need what key's close changed, which the orchestrator
// updates. From the stored relations.
export async function nearby(site, key, waitedOn) {
  const cards = await builtCards(site);
  const card = cards.get(key);
  const near = new Set([...card.related.map((c) => c.key), ...card.blocks.map((c) => c.key), ...waitedOn]);
  return [...near].filter((k) => cards.get(k)?.lane === 'todo' && !cards.get(k).finished && ['ready', 'staging'].includes(cards.get(k).storedPhase)).sort().map((k) => `related ready: ${k}`);
}

// A dep as the board names it: a card by its full key, an outside blocker as typed.
export const nameOf = (slug, dep) => (outside(dep) ? dep : depKey(slug, dep));

// Sets item's deps (and the ended ones) to {list, ended}, item of file slug, which the caller writes. → what the change
// is: {added, removed}, each blocker by name.
export function setDeps(item, slug, { list, ended }) {
  const was = (item.deps || []).map((d) => nameOf(slug, d));
  if (list.length) item.deps = list; else delete item.deps;
  if (Object.keys(ended).length) item.deps_ended = ended; else delete item.deps_ended;
  const now = list.map((d) => nameOf(slug, d));
  return { added: now.filter((d) => !was.includes(d)), removed: was.filter((d) => !now.includes(d)) };
}

// Sets item's deps to {list, ended}, what a command asked for on reading them as was: a blocker the item gained or lost
// since that read stays so, as does an end recorded since. → setDeps's change
export function changeDeps(item, slug, was = [], { list, ended }) {
  const has = (deps, dep) => deps.some((d) => nameOf(slug, d) === nameOf(slug, dep));
  const now = item.deps || [];
  const deps = [...list.filter((d) => has(now, d) || !has(was, d)), ...now.filter((d) => !has(was, d) && !has(list, d))];
  const ends = Object.entries({ ...ended, ...item.deps_ended }).filter(([d]) => deps.includes(d));
  return setDeps(item, slug, { list: deps, ended: Object.fromEntries(ends) });
}

// [Done clears a task's ready state](../docs/adr/2026-12-21-1900-done-clears-a-tasks-ready-state.md)
// Takes item's ready and staged state, every blocker and any hold an ask for Done left (done-ask.mjs) off it, for the
// caller to write. No blocker lines: a task that is Done waits on nothing.
export function clearReady(item) {
  for (const field of ['todo_phase', 'ready_at', 'staged_at', 'done_asked']) delete item[field];
  dropBlock(item);
  setDeps(item, '', { list: [], ended: {} });
}

// Card key's block time `until` came (board/server.mjs checkPickUps), whoever set it. With no words it is unblocked in
// its item file; with words the task stays blocked, and the orchestrator is asked to check them (blocks.mjs checkWait).
// announce first adds an unblocked card's thread line and, unless a blocker still holds it, ends its block (blockEnded,
// with until); false when those were sent before a restart. → whether it has words to check
export async function pickUp(site, key, until, { announce = true } = {}) {
  const asks = Boolean((await loadToChange(site, key)).item.blocked_until);
  if (announce && !asks) {
    const { line } = await appendStatus(site, key, 'hold-ended', { at: timeWords(until) });
    if (!(await shownCard(site, key)).blockedBy.length) await blockEnded(site, key, line.ts, { until });
  }
  await tidyItem(site, key, endTime);
  return asks;
}

// A blocker of card key closed without landing, named closedBy: with words to check on key, their check also asks if the
// task still applies.
export const askStillApplies = (site, key, closedBy) => editItem(site, key, (item) => {
  if (!item.blocked_until) return false;
  item.unblock_check = closedBy;
});

// The lines of a change setDeps made to card key: a Blocked by or Removed blocker line on key for each blocker, and, for
// a card on a board, an Unblocks or No longer blocks line on it. by is the owner's tap ({who, sendId}), which signs
// key's own lines; except are cards that are going, which take no line.
export async function announceBlockers(site, key, { added, removed }, { by = /** @type {{ who?: string, sendId?: string }} */ ({}), except = /** @type {string[]} */ ([]) } = {}) {
  if (!site) return;
  for (const [command, other, deps] of [['blocker-removed', 'blocks-removed', removed], ['blocked-by', 'unblocks', added]]) {
    for (const dep of deps) {
      if (outside(dep)) {
        const said = await depSaid(parseDep(dep, parseKey(key).file));
        await appendCommand(site, key, { command, text: saying(said, (name) => `${COMMANDS[command]} ${name}`), ...by });
        continue;
      }
      await appendCommand(site, key, { command, card: dep, ...by });
      if (!except.includes(dep)) await appendCommand(site, dep, { command: other, card: key, who: by.who });
    }
  }
}

// docs/adr/2026-11-14-1200-waves-are-dropped-deps-and-related-carry-order-and-grouping.md
// Each waiter of the split card key (cards.mjs splitPlan) trades its dep on key for the split's entries, each card entry
// by bare id in the waiter's own item file, and gets a line in its thread.
export async function moveWaiters(site, key, { entries, words, waiters }) {
  const moved = [];
  for (const w of waiters) {
    const slug = parseKey(w).file;
    const stored = entries.map((d) => (parseKey(d).file === slug ? parseKey(d).id : d));
    const waited = await editItem(site, w, (item) => {
      const kept = (item.deps || []).filter((d) => depKey(slug, d) !== key);
      if (kept.length === (item.deps || []).length) return false;
      setDeps(item, slug, { list: [...new Set([...kept, ...stored])], ended: item.deps_ended || {} });
      return true;
    });
    if (waited) moved.push(w);
  }
  const card = await cardName(site, key);
  for (const w of moved) await appendStatus(site, w, 'split-moved', { card, to: words });
}

// Card gone, a New card that is about to leave its item file, is no blocker any more: each open card waiting on it
// swaps it for the card into it was folded into, or, with no such card, loses it, and either way gets its lines, and
// its Unblocked line and card-unblocked once nothing else blocks it. Run before the card is dropped, while the board
// still reads it as a blocker.
export async function rewireWaiters(site, gone, into) {
  const open = await openKeys(site);
  for (const s of await itemSources(site)) {
    for (const waiting of (await readJSON(s.file, null))?.items || []) {
      const key = `${s.slug}/${waiting.id}`;
      if (!open.has(key) || !(waiting.deps || []).some((d) => !outside(d) && depKey(s.slug, d) === gone)) continue;
      const to = into && (await joinsWaiter(site, key, into)) ? into : null;
      const was = (await shownCard(site, key)).blocked;
      const stored = to && (parseKey(to).file === s.slug ? parseKey(to).id : to);
      const change = await editItem(site, key, (item) => {
        const list = [...new Set((item.deps || []).flatMap((d) => (!outside(d) && depKey(s.slug, d) === gone ? (stored ? [stored] : []) : [d])))];
        // Its words are checked from now where nothing else says when (blocks.mjs checkDueAt).
        if (!list.length && item.blocked_until && !item.block_time) item.block_due_at = new Date().toISOString();
        return setDeps(item, s.slug, { list, ended: item.deps_ended || {} });
      });
      await announceBlockers(site, key, change, { except: [gone] });
      const now = await shownCard(site, key);
      if (was && !now.blocked && now.lane !== 'done') {
        const { line } = await appendStatus(site, key, 'unblocked', { lifted: 'no task blocks it now' });
        await blockEnded(site, key, line.ts);
      }
    }
  }
}

// Refuses a Next that names an unfinished task the card doesn't wait on. A reopened task holds no waiter (domain.mjs
// finished), so a Next may name it.
export async function checkNextDeps(site, key, item, next) {
  const mentions = new Set(next.match(/#?[\w-]+(?:\.[\w-]+)*(?:\/[\w-]+(?:\.[\w-]+)*)*/g) || []);
  const deps = new Set(depCards(parseKey(key).file, item.deps));
  const open = new Set([...(await builtCards(site)).values()].filter((c) => !c.finished).map((c) => c.key));
  for (const source of await itemSources(site)) {
    const itemFile = await readJSON(source.file, null);
    for (const other of itemFile?.items || []) {
      const otherKey = `${source.slug}/${other.id}`;
      if (otherKey === key || deps.has(otherKey) || !open.has(otherKey)) continue;
      const names = [other.id, refOf(itemFile, other), other.ticket].filter(Boolean).flatMap((id) => [id, `${source.slug}/${id}`]);
      if (names.some((name) => mentions.has(name))) fail(`--next names unfinished task ${otherKey}; add it with --blocked-by`);
    }
  }
}

// Whether card into can block waiter: it is not the waiter, and does not wait on it, directly or through others.
async function joinsWaiter(site, waiter, into) {
  if (into === waiter) return false;
  try { await refuseCircles(site, waiter, [into]); } catch (e) { if (e instanceof BoardError) return false; throw e; }
  return true;
}
