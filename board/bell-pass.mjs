// The board server's pushes about its tasks, bells and reminders, and the summary the orchestrator writes for a bell.
import path from 'node:path';
import { endReminder } from './cards.mjs';
import { fail } from './checks.mjs';
import { readItem } from './done-archive.mjs';
import { itemRefs, pushTag, refsIn } from './domain.mjs';
import { editItem } from './edit-item.mjs';
import { readJSON, replaceJSON } from './files.mjs';
import { bellStep } from './bell-step.mjs';
import { withdraw } from '../hub/push.mjs';

const stagesFile = (site) => path.join(site, 'data', 'bell-stages.json');
export const readBellStages = (site) => readJSON(stagesFile(site), {});

export const hasBell = async (site, key) => Boolean((await readItem(site, key)).item.bell);
// Keeps text as task key's next bell push, in place of one not sent yet. → whether it has a bell to push it
export const keepSummary = (site, key, text) => editItem(site, key, (item) => {
  if (!item.bell) return false;
  item.bell_summary = { at: new Date().toISOString(), text };
  return true;
});
// item summary: the same, refused on a task with no bell and with no words.
export async function writeSummary(site, key, text) {
  if (!text?.trim()) fail('item summary needs --text "<the notification>"');
  if (!await keepSummary(site, key, text)) fail(`${key} has no bell, so there is no notification to write`);
}

/**
 * What the server's checks push with: at, when the check began reading the board; out, whether the orchestrator can't
 * write a summary now; send(push, {key, reason, inputs}), which sends and logs a push; log, its audit log.
 * @typedef {{site: string, route: string, at: string, out: boolean, send: Function, log: Function}} PushCheck
 */

// The tasks' pushes at a check, for the built board's items and actions (domain.mjs ownerActions).
// → whether a bell's stage changed, which may open or end a summary wait
/** @param {PushCheck} check @param {any[]} items @param {any[]} actions */
export async function pushTasks(check, items, actions) {
  const { rung, quiet, changed } = await pushBells(check, items, actions);
  await pushReminders(check, items, actions, { rung, quiet });
  return changed;
}

// The belled tasks' pushes (bellStep), against data/bell-stages.json, each under its task's tag. The stages are stored
// before a push goes, so a restart sends none twice. Done ends the bell before its last push, or with none when the
// owner's own Done closed the task, its earlier push withdrawn (hub/push.mjs withdraw).
/** @param {PushCheck} check @param {any[]} items @param {any[]} actions */
async function pushBells({ site, route, at, out, send }, items, actions) {
  const seen = await readBellStages(site);
  const step = bellStep(items, actions, seen, { at, out });
  const changed = JSON.stringify(step.seen) !== JSON.stringify(seen);
  if (changed) await replaceJSON(stagesFile(site), step.seen, { told: false });
  for (const key of step.quiet) await endReminder(site, key, 'bell', 'ended');
  if (step.quiet.length) await withdraw(step.quiet.map(pushTag), route);
  for (const push of step.pushes) {
    if (push.stage === 'done') await endReminder(site, push.key, 'bell', 'sent');
    await send({ kind: 'bell', title: push.title, body: push.body, url: `/${route}/${push.url}`, tag: pushTag(push.key), unseen: push.unseen },
      { key: push.key, reason: "The owner's bell is on this task, and it went idle.", inputs: { stage: push.stage, was: seen[push.key] ?? null } });
  }
  return { rung: new Set(step.pushes.map((p) => p.key)), quiet: new Set(step.quiet), changed };
}

// docs/adr/2026-11-26-2200-a-let-me-know-when-reminder-pushes-once.md
// Each reminder (cards.mjs remindItem) whose event holds: done in Done, needs-you when an action is its own. Each is
// cleared first (cards.mjs endReminder), so it fires once, then pushed under its task's tag, needs-you as its action
// reads, done unseen. A belled task's waits for the bell's push (rung), which stands for it, unless the bell ended with
// none (quiet). A needs-you reminder on a task that closed ends with no push.
/** @param {PushCheck} check @param {any[]} items @param {any[]} actions @param {{rung: Set<string>, quiet: Set<string>}} bells */
async function pushReminders({ site, route, send, log }, items, actions, { rung, quiet }) {
  for (const it of items.filter((i) => i.remindWhen)) {
    if (it.bell && !rung.has(it.key) && !quiet.has(it.key)) continue;
    const action = actions.find((a) => a.tag === pushTag(it.key));
    const done = it.lane === 'done';
    const whenDone = it.remindWhen === 'done';
    if (!done && (whenDone || !action)) continue;
    const sent = whenDone || !done;
    const inputs = { when: it.remindWhen };
    await endReminder(site, it.key, 'remind_when', sent ? 'sent' : 'dropped');
    if (!sent) { log({ call: 'push', key: it.key, reason: 'Its needs-you reminder ended: the task closed without needing the owner.', inputs, result: 'dropped' }); continue; }
    if (rung.has(it.key)) continue;
    const push = whenDone ? { title: `${it.ref} is done`, body: refsIn(it.title, itemRefs(items), it.file), url: `#selectedCard=${encodeURIComponent(it.key)}` } : action;
    await send({ kind: 'reminder', title: push.title, body: push.body, url: `/${route}/${push.url}`, tag: pushTag(it.key), unseen: whenDone },
      { key: it.key, reason: whenDone ? 'The owner asked to know when it is done, and it is.' : 'The owner asked to know when it needs them, and it does.', inputs });
  }
}
