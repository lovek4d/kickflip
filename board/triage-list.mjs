// `triage list`: the whole of Todo for the overnight triage's look over it, a line a task, with the tasks most like it
// ([The board lists the older tasks a new one may replace, at filing and each night](../docs/adr/2026-12-25-1640-the-board-lists-the-older-tasks-a-new-one-may-replace.md)).
import { readArchive } from './cards.mjs';
import { hasLanded } from './lane-of.mjs';
import { lastClosedAt } from './land-records.mjs';
import { likenessOf, nearest } from './likeness.mjs';
import { builtCards, cardNotesOf, liveFiles } from './snapshot.mjs';
import { itemSources } from './files.mjs';

const DAY = 24 * 60 * 60 * 1000;
// How alike an open task is to be named under another, and how many are. An open one costs its key, a landed one its title
// too, so a landed one needs more.
const OPEN = { least: 0.2, most: 3 };
const LANDED = { least: 0.35, most: 2 };

const day = (iso) => { const at = new Date(iso); return `${at.getMonth() + 1}/${at.getDate()}`; };
const agedOf = (it, now) => {
  const days = Math.floor((now.getTime() - Date.parse(it.created)) / DAY);
  return days < 1 ? 'filed today' : `filed ${days}d ago`;
};
// The phase a Todo task is in, and whether it is blocked or already waits on the owner's Done.
const stateOf = (it) => [it.storedPhase === 'staging' ? 'staged' : it.storedPhase || 'new', it.blocked && 'blocked', it.ownerWait === 'close' && 'waiting for Done'].filter(Boolean).join(', ');

const HEAD = (n) => `Todo holds ${n} ${n === 1 ? 'task' : 'tasks'}. Ready, staged and blocked ones are here as what may replace another. "like" names the open tasks closest to one, "landed since" what landed after it was filed; a pair marked kept is the owner's choice, so don't ask about it again.`;
const FOOT = 'On the owner\'s yes, move what is worth keeping with item notes, then item replace <old> --with <new> --text "<why>", or thread <old> --close for one nothing replaces. On their no, item keep <task> --with <the other>.';

// → the lines, every Todo task once, oldest first, but the night's own
export async function triageList(site, now = new Date()) {
  const cards = [...(await builtCards(site)).values()];
  const files = await liveFiles(site);
  const stored = files.flatMap(({ slug, itemFile }) => itemFile.items.map((it) => ({ key: `${slug}/${it.id}`, title: it.title, it, closedAt: lastClosedAt(it) })));
  const nights = new Set(stored.filter(({ it }) => it.triage).map(({ key }) => key));
  const open = cards.filter((c) => c.lane !== 'done' && !nights.has(c.key) && !c.outsiderWait);
  const todo = open.filter((c) => c.lane === 'todo').sort((a, b) => String(a.created).localeCompare(String(b.created)));
  if (!todo.length) return ['Todo is empty'];
  // A task from before created was stored has no age, and nothing is known to have landed since it.
  const oldest = todo.map((t) => t.created).filter(Boolean).sort()[0];
  const archive = (await readArchive(site)).filter((a) => a.closed_at > oldest && hasLanded(a.item));
  const landed = [...stored.filter(({ it, closedAt }) => it.lane === 'done' && closedAt > oldest && hasLanded(it)),
    ...archive.map((a) => ({ key: a.key, title: a.item.title, it: a.item, closedAt: a.closed_at }))];
  const archived = (await itemSources(site)).map(({ slug, dir }) => ({ slug, dir, itemFile: { items: archive.filter((a) => a.file === slug).map((a) => a.item) } }));
  const notes = { ...await cardNotesOf(archived), ...await cardNotesOf(files) };
  const like = likenessOf([...open, ...landed], notes);

  const kept = new Map(todo.map((t) => [t.key, new Map()]));
  for (const { key, it } of stored) {
    for (const k of it.kept_with || []) {
      kept.get(key)?.set(k.key, k.at);
      kept.get(k.key)?.set(key, k.at);
    }
  }
  const lines = todo.flatMap((t) => {
    const pairs = kept.get(t.key);
    const mark = (key) => (pairs.has(key) ? ` (kept ${day(pairs.get(key))})` : '');
    const near = nearest(like, t, open, OPEN);
    const done = nearest(like, t, landed.filter((l) => l.closedAt > t.created), LANDED);
    const others = [...pairs.keys()].filter((key) => ![...near, ...done].some((n) => n.key === key));
    return [
      `${t.key} "${t.title}" · ${stateOf(t)}${t.created ? ` · ${agedOf(t, now)}` : ''}${t.tags.length ? ` · ${t.tags.join(', ')}` : ''}${t.parent ? ` · from ${t.parent.key}` : ''}`,
      near.length + others.length && `  like ${[...near.map((n) => n.key), ...others].map((key) => `${key}${mark(key)}`).join(', ')}`,
      done.length && `  landed since: ${done.map((n) => `${n.key} "${n.title}" ${day(n.closedAt)}${mark(n.key)}`).join(', ')}`,
    ].filter(Boolean);
  });
  return [HEAD(todo.length), ...lines, FOOT];
}
