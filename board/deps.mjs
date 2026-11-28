// docs/adr/2026-11-28-2300-blocked-by-names-another-boards-task-or-a-pr.md
// The one reading of a dep, an entry in a card's deps (its Blocked by). It is one of:
// - a card on this board, by its bare id in the card's own item file or by <file>/<id>;
// - another board's task, <route>:<file>/<id>, its route the board's site under the hub's sites;
// - a PR, owner/repo#<n>; `#<n>` names one in the board's repo, which --blocked-by stores in the full form.
// A card waits on a dep outside this board until its end is recorded on the card, in deps_ended {<dep>: {at, how}}:
// the other board's close writes it (cards.mjs endOutsideDep), and the hub's GitHub check writes a PR's merge or close.
const TASK = /^([\w-]+):([^/\s:#]+)\/([^/\s:#]+)$/;
const PR = /^(?:([\w.-]+\/[\w.-]+))?#(\d+)$/;
const CARD = /^[^/\s:#]+(?:\/[^/\s:#]+)?$/;

// dep, read in item file slug of a board whose repo is repo (for `#<n>`). → {kind: 'card', key}, {kind: 'task', route,
// key, name}, {kind: 'pr', repo, number, name}, or null when it is none of them. name is the dep as deps stores it.
export function parseDep(dep, slug, repo = null) {
  const value = String(dep).trim();
  const task = TASK.exec(value);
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
export const outside = (d) => TASK.test(String(d)) || PR.test(String(d));

// How an outside dep's link reads and where it goes, on the card's Blocked by and its footer: a task links to its card
// on the other board's page, a PR to GitHub.
export function outsideLink(d) {
  return d.kind === 'task'
    ? { key: d.name, ref: d.name, url: `/${d.route}/#selectedCard=${encodeURIComponent(d.key)}` }
    : { key: d.name, ref: d.name, url: `https://github.com/${d.repo}/pull/${d.number}` };
}
