// docs/adr/2026-12-05-0214-triage-tags-a-new-task-only-with-a-live-tag-that-obviously-fits.md
// The board's tags as its tasks carry them, and what a New task's triage is told of them.

const closed = (c) => (c.lane === 'done' ? 1 : 0);
// The tags carried by cards, archived ones (names, any case) left out, most carried first: [{name, cards}], each tag's
// cards the open ones first, then the Done ones newest closed first, and its name as the first of them spells it.
export function liveTags(cards, archived = []) {
  const gone = new Set(archived.map((t) => t.toLowerCase()));
  const tags = new Map();
  for (const c of [...cards].sort((a, b) => closed(a) - closed(b) || String(b.closedAt ?? '').localeCompare(String(a.closedAt ?? '')))) {
    for (const name of c.tags || []) {
      const low = name.toLowerCase();
      if (gone.has(low)) continue;
      if (!tags.has(low)) tags.set(low, { name, cards: [] });
      tags.get(low).cards.push(c);
    }
  }
  return [...tags.values()].sort((a, b) => b.cards.length - a.cards.length);
}

const TAG_EXAMPLES = 3;
// What a New task's triage is told of the board's tags, from the other sorted cards that carry them; nothing on a board
// with none. A task still waiting from outside the repo names no example.
export function tagsLine(items, it, archived) {
  const tags = liveTags(items.filter((o) => o.kind === 'work' && o.key !== it.key && !o.unsorted && !o.outsiderWait), archived);
  if (!tags.length) return '';
  const listed = tags.map((t) => `"${t.name}" (on ${t.cards.slice(0, TAG_EXAMPLES).map((c) => `"${c.title}"`).join(', ')})`);
  return ` Tags (add --tag <name>, repeatable, only when one obviously fits a tag the owner made; most tasks get none): ${listed.join('; ')}.`;
}
