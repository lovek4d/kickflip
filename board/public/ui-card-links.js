// [Tags and Related to share one search add chip](../../docs/adr/2026-12-02-1240-tags-and-related-to-share-one-search-add-chip.md)
// The open card's rows of chips (app-cards.js detail), Tags, the card links, Blocked by and Blocks, and their searches'
// hits. Load it after ui-cards.js.
(function () {
  const { esc, linkText, refText, taskLink, laneRing, searchWords, matchesWords, cardMatches, marked, markHtml, tagMark, triesNow, markClass, markAttrs, markRole, attrsHtml } = globalThis.BoardUI;
  // [A removed chip turns red with an undo, and is sent as it goes](../../docs/adr/2026-12-26-0345-a-removed-chip-turns-red-with-an-undo.md)
  // The ring round a red chip's undo icon, left (0 to 1) of it still drawn, and how far its line is offset for that.
  const ringOffset = (left) => String(Math.round(1000 * (1 - left)) / 10);
  const undoIcon = (left) => `<svg class="undo-ring" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.5"/><circle class="left" cx="12" cy="12" r="10.5" pathLength="100" style="stroke-dashoffset:${ringOffset(left)}"/></svg>`
    + '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';
  // One chip {html, value?, name?, remove?, cls?, held?}. With name, what it is in words, it has a × that takes value
  // off the row at names, labelled remove. held {left, going} is a removed one the owner can still bring back: red, its
  // html inert, and the undo in the ×'s own button, so it is as wide as it was; going, it is shrinking away.
  // mark is where its pick or removal is while the board doesn't have it (ui-snapshot.js tapped); one coming off has no ×.
  /** @param {{html: string, value?: string, name?: string, remove?: string, cls?: string, mark?: any, held?: {left: number, going: boolean} | null}} chip @param {string} [at] */
  function chipHtml({ html, value, name, remove = `Remove ${name}`, cls, mark, held }, at) {
    const classes = ['add-chip', cls, mark && !held && markClass(mark), held && 'leaving', held?.going && 'going'].filter(Boolean).join(' ');
    if (!name) return `<span class="${classes}">${html}</span>`;
    if (mark?.off) return `<span class="${classes}">${html}<button type="button" disabled aria-hidden="true">×</button></span>`;
    const button = `<button type="button" data-chip-remove="${esc(value)}" data-add-row=${at} aria-label="${esc(held ? `Undo removing ${name}` : remove)}">${held ? undoIcon(held.left) : '×'}</button>`;
    return `<span class="${classes}" data-chip="${esc(value)}" data-name="${esc(name)}">${held ? `<span class="chip-name" inert>${html}</span>` : html}${button}</span>`;
  }
  // A row's chips of list, each through chip(entry, mark), markOf giving its mark. One the owner removed has shrunk away,
  // so it is left out while its removal is on its first try, and is back, coming off, once that failed.
  const markedChips = (list, markOf, chip) => list.map((e) => ({ e, mark: markOf(e) })).filter(({ mark }) => !(mark?.off && mark.state === 'sending' && !mark.back))
    .map(({ e, mark }) => ({ ...chip(e, mark), mark }));
  // A chip's name with its mark's words, a button while a tap on it tries now, else with attrs.
  const chipName = (name, mark, attrs = '') => `<span${triesNow(mark) ? '' : attrs}${mark ? attrsHtml({ ...(triesNow(mark) || !attrs ? markRole(mark) : {}), ...markAttrs(mark) }) : ''}>${esc(name)}</span>`;
  // A linked task's chip, opening it with its lane ring; another board's task or a PR links out and wraps.
  const linkChip = (l, words = {}) => ({ value: l.key, cls: l.url !== undefined ? 'outside' : '', html: taskLink(l.key, l.ref, l.lane, { cls: 'card-link', url: l.url }), ...words });
  // Parent's and Children's row: those links are set elsewhere, so a chip only opens its task.
  const linkRow = (links) => links.map((l) => chipHtml(linkChip(l))).join(' ');
  // SearchAddChip: each chip, then + <add>, or, while the row's search is open (search: {typed, hits}), its field in the
  // add chip's place, with the hits under the row. row names the row in app-cards.js ADD_ROWS, which holds what its
  // hits, picks and ×s do. held(row, value) → a removed chip's {left, going}, or null (app-chip-undo.js).
  /** @param {{row: string, key: string, add: string, label: string, chips: any[], search?: any, held?: (row: string, value: string) => any}} spec */
  function searchAddChip({ row, key, add, label, chips, search, held = () => null }) {
    const at = `"${row}" data-key="${esc(key)}"`;
    const end = !search ? `<button type="button" class="add-open" data-add-open=${at}>+ ${add}</button>`
      : `<span class="add-field"><input type="text" data-add-field=${at} data-own-escape value="${esc(search.typed)}" placeholder="Search" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="${esc(label)}"><button type="button" data-add-cancel aria-label="Close the search">×</button></span><div class="add-hits" role="listbox">${addHits(search.hits)}</div>`;
    return [...chips.map((c) => chipHtml({ ...c, held: held(row, c.value) }, at)), end].join(' ');
  }
  // A search's hits, each {value, html, group?, cls?, off?}, under a heading where the group starts, then its note, red
  // when it is a fault. The hit at hot, the first unless the search says another or -1 for none, is hot: Enter picks it.
  // An off hit is drawn disabled, never hot.
  function addHits({ hits, note, fault, hot = 0 }) {
    return hits.map((h, i) => `${h.group && h.group !== hits[i - 1]?.group ? `<div class="add-group">${h.group}</div>` : ''}<button type="button" role="option" class="add-hit${h.cls ? ` ${h.cls}` : ''}${i === hot && !h.off ? ' hot' : ''}" data-add-pick="${esc(h.value)}"${h.off ? ' disabled' : ''}>${h.html}</button>`).join('')
      + (note ? `<p class="add-note${fault ? ' fault' : ''}">${note}</p>` : '');
  }
  // The open card's Tags row: each tag whole, its name opening the tag's banner (app-search.js showTag), then + Add tag.
  const tagRow = (it, search) => searchAddChip({ row: 'tags', key: it.key, add: 'Add tag', label: `Tag ${it.ref}`, search, held: it.held,
    chips: markedChips(it.tagsDrawn ?? it.tags ?? [], (t) => tagMark(it, t), (t, mark) => ({ value: t, html: chipName(t, mark, ` role="button" tabindex="0" data-tag-filter="${esc(t)}"`), name: `the tag ${t}` })) });
  // The board's tags for the Tags row's search, each with the count of work cards carrying it, most used first, then by name.
  // Names differing only in case are one tag, spelled as first met.
  // archived is the board's archived tag names (board.archivedTags): each is flagged archived, and one no card carries is
  // listed too, with a count of 0.
  function boardTags(items, archived = []) {
    const byName = new Map();
    for (const it of items) {
      if (it.kind !== 'work') continue;
      for (const name of it.tags || []) {
        const tag = byName.get(name.toLowerCase()) || { name, count: 0 };
        tag.count += 1;
        byName.set(name.toLowerCase(), tag);
      }
    }
    for (const name of archived) if (!byName.has(name.toLowerCase())) byName.set(name.toLowerCase(), { name, count: 0 });
    for (const tag of byName.values()) if (archived.some((a) => a.toLowerCase() === tag.name.toLowerCase())) tag.archived = true;
    return [...byName.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }
  // The Tags search's hits for the words typed: the board's unarchived tags (boardTags) whose name holds them, leaving out
  // the card's own, each with its count, one named exactly as typed first; then, for a typed name no tag has, New tag, or for an archived tag's name, its
  // Archived row. The rules for a name are board/cards.mjs tagName's, which the board applies.
  const TAG_MAX = 48;
  function tagHits(it, tags, typed) {
    const name = String(typed || '').trim().replace(/\s+/g, ' ');
    const words = searchWords(typed);
    const same = (a, b) => a.toLowerCase() === b.toLowerCase();
    const offered = tags.filter((t) => !t.archived && !(it.tags || []).some((own) => same(own, t.name)));
    const hits = offered.filter((t) => matchesWords(words, [t.name])).sort((a, b) => Number(same(b.name, name)) - Number(same(a.name, name)))
      .map((t) => ({ value: t.name, html: `<span class="add-name">${marked(t.name, words)}</span><span class="add-count">${t.count}</span>` }));
    const fault = name.includes(',') ? 'A tag takes no comma.' : name.length > TAG_MAX ? `A tag is ${TAG_MAX} characters at most.` : '';
    if (fault) return { hits, note: fault };
    const known = tags.find((t) => same(t.name, name));
    if (known?.archived) hits.push({ value: known.name, cls: 'archived', html: `<span class="add-name">${marked(known.name, words)}</span><span class="add-count">Archived</span>` });
    else if (name && !known) hits.push({ value: name, html: `<span class="add-name">New tag “${esc(name)}”</span>` });
    if (hits.length) return { hits };
    return { hits, note: name ? 'Already on this card.' : tags.some((t) => !t.archived) ? 'No more tags.' : 'No tags on this board yet: type one.' };
  }
  const LINK_HITS = 8;
  const cardHit = (c, words, links) => `<span class="link-ref">${marked(c.ref, words)}${laneRing(c.lane)}</span><span class="add-name">${markHtml(refText(c.title, links), words)}</span>`;
  // A task search's hits: this board's work cards whose key, ticket or title has the words (cardMatches), leaving out
  // those in left, open ones first and then Done, at most LINK_HITS, each under groupOf(card).
  /** @returns {{value: string, group: string, cls?: string, html: string}[]} */
  function taskHits(items, words, links, left, groupOf) {
    const found = items.filter((c) => c.kind === 'work' && !left.has(c.key) && cardMatches(c, words, links));
    return [...found.filter((c) => c.lane !== 'done'), ...found.filter((c) => c.lane === 'done')].slice(0, LINK_HITS)
      .map((c) => ({ value: c.key, group: groupOf(c), cls: c.lane === 'done' ? 'done' : '', html: cardHit(c, words, links) }));
  }
  // docs/adr/2026-11-25-0405-the-owner-links-and-unlinks-a-cards-related-to-by-hand.md
  // The open card's Related to row: each linked card as a chip that opens it, then + Add link.
  const relatedRow = (it, search) => searchAddChip({ row: 'related', key: it.key, add: 'Add link', label: `Link ${it.ref} to a card`, search, held: it.held,
    chips: (it.related || []).map((l) => linkChip(l, { name: `the link to ${l.ref}` })) });
  // The Related to search's hits for the words typed, leaving out the card itself and the cards it links.
  function linkHits(it, items, typed, links = {}) {
    const words = searchWords(typed);
    if (!words.length) return { hits: [], note: 'Type a key or title.' };
    const linked = new Set([it.key, ...(it.related || []).map((l) => l.key)]);
    const hits = taskHits(items, words, links, linked, (c) => (c.lane === 'done' ? 'Done' : 'Open'));
    return { hits, note: hits.length ? '' : 'No card matches.' };
  }
  // docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md
  // A condition's pick and its chip's value: what follows UNTIL is the condition's words. A dep never holds a space, so
  // no blocker's key starts with it.
  const UNTIL = 'until ';
  // The open card's Blocked by row: each dep as a chip, then its condition (it.condition) as a chip that wraps, then
  // + Add blocker.
  const blockedRow = (it, search, links = {}) => searchAddChip({ row: 'blocked', key: it.key, add: 'Add blocker', label: `Block ${it.ref} by`, search, held: it.held,
    chips: [...(it.blockers || []).map((l) => linkChip(l, { name: `the blocker ${l.ref}` })),
      ...(it.condition ? [{ value: `${UNTIL}${it.condition}`, cls: 'cond', html: `<span><span class="word">until</span> ${linkText(it.condition, links)}</span>`, name: 'the condition', remove: 'Clear the condition' }] : [])] });
  // The open card's Blocks row, Blocked by seen from the blocker: each task it blocks as a chip, then + Add task.
  const blocksRow = (it, search) => searchAddChip({ row: 'blocks', key: it.key, add: 'Add task', label: `Block a task by ${it.ref}`, search, held: it.held,
    chips: (it.blocks || []).map((l) => linkChip(l, { name: `the block on ${l.ref}`, remove: `Stop blocking ${l.ref}` })) });
  // A PR or another board's task as typed, the forms board/deps.mjs reads: what the board is asked to check.
  const OUTSIDE_REF = /^(?:[\w-]+:[^/\s:#]+\/[^/\s:#]+|(?:[\w.-]+\/[\w.-]+)?#\d+)$/;
  // One word with a # or a route's colon, not yet a ref: it offers no condition.
  const halfRef = (text) => !/\s/.test(text) && (text.includes('#') || /^[\w-]+:[\w./-]*$/.test(text));
  // Only an open work card waits on anything or can be waited on in a circle.
  const openWork = (items) => items.filter((c) => c.kind === 'work' && c.lane !== 'done');
  // The keys reached from key through any chain, step(keys) giving those one link on.
  function chain(key, step) {
    const seen = new Set();
    for (let at = [key]; at.length;) {
      at = step(at).filter((k) => !seen.has(k));
      at.forEach((k) => seen.add(k));
    }
    return seen;
  }
  // The open cards waiting on key: none of them can block it.
  const waitersOf = (key, open) => chain(key, (at) => open.filter((c) => (c.blockers || []).some((b) => at.includes(b.key))).map((c) => c.key));
  // What key waits on: it can block none of them.
  const waitsOn = (key, open) => chain(key, (at) => open.filter((c) => at.includes(c.key)).flatMap((c) => (c.blockers || []).map((b) => b.key)));
  // How an outside blocker the board checked (outside-deps.mjs checkBlocker) reads under its name.
  const outsideWords = ({ kind, route, ended }) => (kind === 'pr'
    ? (ended ? `Pull request, ${ended} already: it adds as a chip and blocks nothing` : 'Open pull request. Blocks until it merges or closes')
    : (ended ? `Task on ${route}, ${ended} already: it adds as a chip and blocks nothing` : `Task on ${route}. Blocks until it closes`));
  // The Blocked by search's hits for the words typed, grouped: Tasks, leaving out the card, its blockers and the cards
  // that wait on it; then a PR or another board's task typed whole (a lone number is #<n>), as checked(ref) has the
  // board's answer ({name, ref, kind, route?, ended} or {error}), or null while it is asked; then, for any other words, the
  // condition, last. Enter takes the first task; a found outside blocker only when no task matches; a condition only for
  // two or more words that match no task and replace no condition. A ref, whole or half typed, offers no condition.
  function blockHits(it, items, typed, checked, links = {}) {
    const text = String(typed || '').trim().replace(/\s+/g, ' ');
    const words = searchWords(text);
    if (!words.length) return { hits: [], note: 'Type a task, #12, owner/repo#12, another board’s route:file/T-5, or what must happen first.' };
    const left = new Set([it.key, ...(it.blockers || []).map((b) => b.key), ...waitersOf(it.key, openWork(items))]);
    const hits = taskHits(items, words, links, left, () => 'Tasks');
    const ref = OUTSIDE_REF.test(text) ? text : /^\d+$/.test(text) ? `#${text}` : null;
    if (ref) {
      const group = 'Pull request or other board';
      const answer = checked(ref);
      if (!answer) return { hits: [...hits, { value: '', group, off: true, html: `<span class="add-name">${globalThis.BoardUI.iconText('spinner', 'current', '')}Checking ${esc(ref)}…</span>` }] };
      if (answer.error) return { hits, note: esc(answer.error), fault: true };
      if ((it.blockers || []).some((b) => b.key === answer.name)) return { hits, note: `${esc(answer.ref)} is already on this task.` };
      return { hits: [...hits, { value: answer.name, group, html: `<span class="add-name">${esc(answer.ref)}<span class="add-sub">${esc(outsideWords(answer))}</span></span>` }] };
    }
    if (halfRef(text)) return { hits, note: 'Finish it as #12, owner/repo#12 or route:file/T-5.' };
    const has = it.condition;
    const found = hits.length;
    hits.push({ value: `${UNTIL}${text}`, group: 'Condition',
      html: `<span class="add-name">${has ? `Replace “until ${refText(has, links)}” with “until ${esc(text)}”<span class="add-sub">A task holds one condition. Tap to replace it.</span>` : `Blocked until “${esc(text)}”`}</span>` });
    const phrase = words.length > 1;
    return { hits, hot: found || (phrase && !has) ? 0 : -1,
      note: !found && !phrase ? `No task matches “${esc(text)}”. Enter does nothing here: tap the row to block until that.` : '' };
  }
  // The Blocks search's hits for the words typed: this board's open tasks, leaving out the card, those it blocks already
  // and those it waits on, which would make a circle. A task blocks no PR, other board or condition.
  function blocksHits(it, items, typed, links = {}) {
    const words = searchWords(typed);
    if (!words.length) return { hits: [], note: 'Type a key or title.' };
    const open = openWork(items);
    const left = new Set([it.key, ...(it.blocks || []).map((l) => l.key), ...waitsOn(it.key, open)]);
    const hits = taskHits(open, words, links, left, () => 'Tasks');
    return { hits, note: hits.length ? '' : 'No task matches.' };
  }
  Object.assign(globalThis.BoardUI, { chipHtml, markedChips, chipName, ringOffset, undoIcon, linkRow, searchAddChip, addHits, boardTags, tagHits, tagRow, relatedRow, linkHits, UNTIL, blockedRow, blockHits, blocksRow, blocksHits });
})();
