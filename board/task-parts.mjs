// [An old tap on a task never undoes a newer one](../docs/adr/2026-12-31-1240-an-old-tap-on-a-task-never-undoes-a-newer-one.md)
// The parts of a task the owner's taps set, each with the time it was last changed (page-changes.mjs), under the name a
// page's tap sends for it (public/app-outbox.js settingOf): "<task's key> <part>". The parts are state (Done or
// not, its Start and its own block), bump, bell, force, and one for each tag, reviewer, link and blocker.
import { nameOf } from './blockers.mjs';
import { isOver } from './is-over.mjs';
import { taking } from './made.mjs';
import { boardTimes, savedSettings } from './page-changes.mjs';

export const tagPart = (name) => `tag ${name.toLowerCase()}`;
export const reviewerPart = (id) => `reviewer ${id}`;
export const relatePart = (key) => `relate ${key}`;

// What of item's state a tap sets: whether it landed or closed, whether it is over (is-over.mjs isOver), which the owner's
// Done on a landed task changes alone, whether it has its Start, and its block. Its phases and its moves
// between open lanes are none: the board makes those as work goes on, often in answer to the owner's last tap, and the
// next one, made offline with it, still counts (tap-plan.mjs tapPlan refuses one the task has moved past, saying why). Nor
// is when its block's words are looked at next. The end of a block whose time came records nothing either (edit-item.mjs
// tidyItem).
const stateOf = (item) => JSON.stringify([item.lane === 'done', isOver(item), Boolean(item.go_ahead), Boolean(item.held),
  item.blocked_until ?? null, item.held || !item.blocked_until ? item.block_time ?? null : null]);

// Each part of item, in item file slug, that is set, with what it is set to.
/** @param {string} slug @param {any} item @returns {Map<string, string>} */
function partsOf(slug, item) {
  const on = [
    ...(item.bell ? ['bell'] : []),
    ...(item.tags ?? []).map(tagPart), ...(item.extra_reviewers ?? []).map(reviewerPart),
    ...(item.related ?? []).map((other) => relatePart(nameOf(slug, other))),
    ...(item.deps ?? []).map((dep) => `blocker ${nameOf(slug, dep)}`),
  ];
  // Force run put on again once it no longer stands is a change too, so it goes by when it was put on.
  return new Map([['state', stateOf(item)], ['force', item.force_run ?? ''], ...on.map((part) => /** @type {[string, string]} */ ([part, 'on']))]);
}

// Records that parts of the task at key changed: now, or, while a page's tap is being taken, when the owner made it. A
// link is a part of both its tasks.
/** @param {string} site @param {string} key @param {string[]} parts */
export async function changedParts(site, key, parts) {
  const names = [...new Set(parts)].flatMap((part) => [`${key} ${part}`, ...(part.startsWith('relate ') ? [`${part.slice('relate '.length)} ${relatePart(key)}`] : [])]);
  const own = taking.getStore();
  if (own?.open) own.entries.push(...names);
  else await savedSettings(boardTimes(site), names);
}

// Runs edit(item) on the task at key in item file slug, and records each part it changed, with those in named, which the
// caller sets whether or not they move: an older tap that would move one may still be on its way. → edit's answer
/** @param {string} site @param {{key: string, slug: string, named: string[]}} task @param {any} item @param {(item: any) => any} edit */
export async function editParts(site, { key, slug, named }, item, edit) {
  const before = partsOf(slug, item);
  const out = await edit(item);
  const after = partsOf(slug, item);
  const moved = [...new Set([...before.keys(), ...after.keys()])].filter((part) => before.get(part) !== after.get(part));
  // An item file off any board has no taps.
  if (site) await changedParts(site, key, [...named, ...moved]);
  return out;
}
