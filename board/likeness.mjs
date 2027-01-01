// [The board lists the older tasks a new one may replace, at filing and each night](../docs/adr/2026-12-25-1640-the-board-lists-the-older-tasks-a-new-one-may-replace.md)
// How alike two tasks are, from their titles and the words they were filed with, so the orchestrator is shown the few
// worth reading. It only lists: what a likeness means is the orchestrator's to judge. Pure: callers hand in the notes.

// How many times a title's word counts beside one of the notes'.
const TITLE_WEIGHT = 3;
// How many open tasks like it a new one is shown, and the least likeness they have.
const LISTED = 10;
const LEAST_LISTED = 0.1;

const STOP = new Set(['about', 'also', 'board', 'boards', 'card', 'cards', 'could', 'does', 'each', 'every', 'from', 'have', 'into', 'just',
  'like', 'make', 'more', 'only', 'over', 'should', 'some', 'task', 'tasks', 'than', 'that', 'them', 'then', 'there', 'their', 'they',
  'this', 'what', 'when', 'which', 'with', 'would']);
const stem = (w) => w.replace(/(?:ing|ed|es|s)$/, (end) => (w.length - end.length >= 4 ? '' : end));
// The words of text that say what it is about: four letters or more, no STOP word, with a plural or verb ending dropped.
const wordsOf = (text) => String(text).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !STOP.has(w)).map(stem);
const untyped = (title) => String(title).replace(/^[a-z]+(\([^)]*\))?!?:/i, '');

// What a task was filed with: its notes' Original task and Orchestrator triage sections (lead-notes.mjs), else nothing.
// An Original task that quotes the task it came from (create-item.mjs taskOriginal) says nothing of this one, and would
// make every task from one parent alike.
export function filedWords(notes) {
  const [, original, triage] = /^## Original task\n([\s\S]*?)^## Orchestrator triage\n([\s\S]*?)^## Working notes$/m.exec(notes ?? '') ?? ['', '', ''];
  return /^(From|Split from) \S+\/\S+: /.test(original) ? triage : `${original}\n${triage}`;
}

// → likeness(a, b), 0 to 1, between any two of tasks [{key, title}]: the cosine of their words, each weighed by how few
// of tasks hold it. notes is their markdown by key.
export function likenessOf(tasks, notes = {}) {
  const counts = new Map(tasks.map(({ key, title }) => {
    const words = new Map();
    const count = (text, by) => { for (const w of wordsOf(text)) words.set(w, (words.get(w) ?? 0) + by); };
    count(untyped(title), TITLE_WEIGHT);
    count(filedWords(notes[key]), 1);
    return [key, words];
  }));
  const holders = new Map();
  for (const words of counts.values()) for (const w of words.keys()) holders.set(w, (holders.get(w) ?? 0) + 1);
  const vectors = new Map([...counts].map(([key, words]) => {
    const weights = new Map([...words].map(([w, n]) => [w, n * Math.log(1 + tasks.length / holders.get(w))]));
    return [key, { weights, length: Math.hypot(...weights.values()) }];
  }));
  return (a, b) => {
    const [short, long] = [vectors.get(a.key), vectors.get(b.key)].sort((x, y) => x.weights.size - y.weights.size);
    let shared = 0;
    for (const [w, n] of short.weights) shared += n * (long.weights.get(w) ?? 0);
    return shared && shared / (short.length * long.length);
  };
}

// Those of others whose likeness to it is at least `least`, most alike first, at most `most`.
export const nearest = (like, it, others, { least, most }) => others.filter((o) => o.key !== it.key)
  .map((o) => ({ o, by: like(it, o) })).filter(({ by }) => by >= least).sort((a, b) => b.by - a.by).slice(0, most).map(({ o }) => o);

export const namedList = (tasks) => tasks.map((t) => `${t.key} "${t.title}"`).join(', ');
// What the orchestrator does with the open tasks listed as like task key.
export const REPLACES = (key) => `Fold ${key} into an unstarted one of the same feature or fix, or one it makes unnecessary into ${key}: read both, move what is worth keeping with item notes, then item replace <dropped> --with <kept> --text "<why>". Else say why ${key} stands alone.`;

// The open tasks among a built board's items most like it, for its triage or once it is filed: the ones to fold it with.
export function relatedCandidates(items, it, notes) {
  const tasks = items.filter((o) => o.kind === 'work');
  return nearest(likenessOf(tasks, notes), it, tasks.filter((o) => o.lane !== 'done' && !o.unsorted && !o.outsiderWait), { least: LEAST_LISTED, most: LISTED });
}
