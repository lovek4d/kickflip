// `item replace` and `item keep`: what the orchestrator records when one task does another's work, and when the owner
// chose to keep both ([The board lists the older tasks a new one may replace, at filing and each night](../docs/adr/2026-12-25-1640-the-board-lists-the-older-tasks-a-new-one-may-replace.md)).
import { actorNow } from './actor.mjs';
import { allowed } from './autonomous.mjs';
import { appendMessage, cardName, loadToChange, readArchive, refuseUnreadEdit, setItem } from './cards.mjs';
import { fail, needSite, text } from './checks.mjs';
import { readItem } from './done-archive.mjs';
import { editItem } from './edit-item.mjs';
import { refuseCloseWhileAsking } from './questions.mjs';
import { closeRefusal, saySwitchClosed } from './switch-close.mjs';
import { linkedWith } from './task-links.mjs';
import { offerDone } from './todo-phase.mjs';

// The task `other` names beside key, on the board or in its archive. → {title, archived}
async function otherTask(site, key, other) {
  if (other === key) fail(`--with names the other task, not ${key} itself`);
  const archived = (await readArchive(site)).find((a) => a.key === other);
  const { title } = archived ? archived.item : (await readItem(site, other)).item;
  return { title, archived: Boolean(archived) };
}

// Records that task `by` does the work of `old`: the two are linked, a line on old names `by` and why, and old waits on
// the owner's Done, or closes while the Close switch is on and may close it. An archived `by`, which holds no links, is
// named in the line alone. Every refusal comes before anything is written.
// → {closed, refusal: why the switch, on, left it open, or null}
export async function replaceItem(site, old, { by, why, refs, replyOn }, options) {
  needSite(site);
  if (actorNow().role !== 'orchestrator') fail('only the orchestrator runs item replace');
  const reason = text(why, '--text');
  if ((await loadToChange(site, old)).item.lane === 'done') fail(`${await cardName(site, old)} is already Done`);
  const { title, archived } = await otherTask(site, old, by);
  await refuseUnreadEdit(site, old);
  await refuseCloseWhileAsking(site, old);
  const links = !archived && !(await linkedWith(site, by)).has(old);
  if (!links && replyOn !== undefined) fail(`--reply-on goes before a link's line, and this adds no link: answer first with reply ${old} --text`);
  if (links) await setItem(site, by, { relate: old, replyOn }, options);
  const said = `Replaced by ${await cardName(site, by)} "${title}": ${reason}`;
  const switched = await allowed(site, 'close');
  const refusal = switched ? await closeRefusal(site, old) : null;
  if (switched && !refusal) {
    const { lines } = await setItem(site, old, { done: true, text: said, refs }, options);
    await saySwitchClosed(site, old, said);
    return { closed: true, refusal, lines };
  }
  await appendMessage(site, old, { text: said, refs, close: true });
  await editItem(site, old, offerDone);
  return { closed: false, refusal, lines: [] };
}

// Records the owner's choice to keep key and other apart, on key, which triage list marks on both.
export async function keepBoth(site, key, other) {
  needSite(site);
  await otherTask(site, key, other);
  const at = new Date().toISOString();
  await editItem(site, key, (item) => { item.kept_with = [...(item.kept_with || []).filter((k) => k.key !== other), { key: other, at }]; });
}
