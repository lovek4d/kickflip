// docs/adr/2026-11-28-2300-blocked-by-names-another-boards-task-or-a-pr.md
// The one reading of a dep, an entry in a card's deps (its Blocked by). It is one of:
// - a card on this board, by its bare id in the card's own item file or by <file>/<id>;
// - another board's task, <route>:<file>/<id>, its route the board's site under the hub's sites;
// - a PR, owner/repo#<n>; `#<n>` names one in the board's repo, which --blocked-by stores in the full form.
// A card waits on a dep outside this board until its end is recorded on the card, in deps_ended {<dep>: {at, how}}:
// the other board's close writes it (outside-deps.mjs endOutsideDep), and the hub's GitHub check writes a PR's merge or close.
import { TASK, refUrl } from '../shared/refs.mjs';

const TASK_DEP = /^([\w-]+):([^/\s:#]+)\/([^/\s:#]+)$/;
const PR = /^(?:([\w.-]+\/[\w.-]+))?#(\d+)$/;
const CARD = /^[^/\s:#]+(?:\/[^/\s:#]+)?$/;

// dep, read in item file slug of a board whose repo is repo (for `#<n>`). → {kind: 'card', key}, {kind: 'task', route,
// key, name}, {kind: 'pr', repo, number, name}, or null when it is none of them. name is the dep as deps stores it.
export function parseDep(dep, slug, repo = null) {
  const value = String(dep).trim();
  const task = TASK_DEP.exec(value);
  if (task) return { kind: 'task', route: task[1], key: `${task[2]}/${task[3]}`, name: value };
  const pr = PR.exec(value);
  if (pr) {
    const at = pr[1] || repo;
    return at ? { kind: 'pr', repo: at, number: Number(pr[2]), name: `${at}#${pr[2]}` } : { kind: 'pr', repo: null, number: Number(pr[2]), name: value };
  }
  if (CARD.test(value)) return { kind: 'card', key: value.includes('/') ? value : `${slug}/${value}` };
  return null;
}

// Whether stored dep d is outside this board: another board's task or a PR.
export const outside = (d) => TASK_DEP.test(String(d)) || PR.test(String(d));

// How an outside dep's link reads and where it goes, on the card's Blocked by and its footer: a task links to its card
// on the other board's page, a PR to GitHub. task is a task dep's drawn ref (task-ref.mjs), whose url is null once its
// board is gone; a build that read none names the task as the dep does.
export function outsideLink(d, task) {
  if (task) return { key: d.name, ref: task.shown, url: task.url, task };
  return { key: d.name, ref: d.name, url: refUrl(d.kind === 'task' ? { type: TASK, ...d } : { type: 'pr', project: d.repo, id: d.number }) };
}
