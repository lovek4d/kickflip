// Work card renderers: the lines and chips of a card in a lane, on the board page. Needs ui.js, ui-enums.js and ui-progress-bar.js.
(function () {
  const { esc, escText, ago, lasted, clock, cardTime, etaLine, workingLine, thinkingLine, withCount, PAUSED, badge, cardBumpItem, withdrawButton, BUTTON, ACTION_KIND, BUILDER_KIND, PR_STATE, PHASES, LINK_ARROW, progressBar } = globalThis.BoardUI;
  const EXTERNAL = { target: '_blank', rel: 'noopener' };
  // The PR badge is the one place a PR's state and CI show: its mark and tone, with the state and the CI in its title
  // (docs/adr/2026-11-14-1600-a-prs-one-badge-shows-draft-ready-by-ci-or-merged.md): draft grey ●, ready by CI orange ●,
  // red ✗ or green ✓, merged purple ✓, closed grey ✗. A card with several PRs shows a badge for each, in its order
  // (docs/adr/2026-11-03-1904-a-card-holds-several-prs-across-repos.md).
  const READY_BY_CI = { pass: { tone: 'ready', mark: ' ✓' }, none: { tone: 'ready', mark: ' ✓' }, fail: { tone: 'danger', mark: ' ✗' }, pending: { tone: 'notice', mark: ' ●' } };
  const PR_LOOK = {
    [PR_STATE.draft]: { tone: 'quiet', mark: ' ●', label: 'Draft' },
    [PR_STATE.merged]: { tone: 'merged', mark: ' ✓', label: 'Merged' },
    [PR_STATE.closed]: { tone: 'quiet', mark: ' ✗', label: 'Closed' },
  };
  // docs/adr/2026-11-06-1547-a-cards-pr-badges-stay-once-added.md: a PR no longer open keeps its reviewer chips at their
  // last state, gray.
  const keeps = (pr) => pr?.status === PR_STATE.merged || pr?.status === PR_STATE.closed;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const ciWords = (c) => !c ? '' : { pass: 'CI passed', none: 'no CI checks', fail: `CI failing: ${plural(c.fail, 'check')}`, pending: `CI waiting: ${c.pending} of ${plural(c.total, 'check')}` }[c.state] || '';
  const prChips = (it) => (it.prs || []).map(prChip).join('');
  // A PR's short name, its repo's name and number: kickflip#6.
  const prName = (pr) => `${(pr.url.match(/github\.com\/[^/]+\/([^/]+)\//) || [])[1] || ''}#${pr.number}`;
  function prChip(pr) {
    const open = pr.status === PR_STATE.open;
    const look = open ? { ...(READY_BY_CI[pr.checks?.state] || READY_BY_CI.pending), label: 'Ready' } : PR_LOOK[pr.status] || { tone: 'quiet', mark: '', label: '' };
    const ci = ciWords(pr.checks) || (open ? 'CI not read yet' : '');
    // docs/adr/2026-11-09-1626-gh-refuses-while-githubs-hourly-limit-holds.md: while GitHub's limit holds the hub's check
    // (pr.limited, its reset), the badge dims and its title says when it resets.
    const note = pr.limited ? `GitHub rate limited, resets at ${clock(new Date(pr.limited))}` : '';
    const title = [look.label, ci, note].filter(Boolean).join(' · ');
    const dim = pr.limited ? { 'data-limited': '' } : {};
    const name = prName(pr);
    const label = look.label ? { title, attrs: { ...EXTERNAL, 'aria-label': `${name}: ${title}`, ...dim } } : { title: note || undefined, attrs: { ...EXTERNAL, ...dim } };
    return badge(look.tone, `${esc(name)}${look.mark}`, { href: pr.url, ...label });
  }
  // docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md: beside the PR badges, in orange (Claude's
  // work), how many PR comments wait on the card for a reply; the waits sheet lists each.
  const commentsChip = (it) => (it.queuedComments ? badge('notice', plural(it.queuedComments, 'comment'), { title: `${plural(it.queuedComments, 'PR comment')} waiting for a reply` }) : '');
  // docs/adr/2026-11-15-0715-a-merge-mode-done-card-shows-its-commit-as-a-badge.md: a Merge-mode Done card's commit, in the PR badge's place: the short sha in mono, purple, linking the commit on GitHub.
  const commitChip = (it) => !it.commit ? '' : badge('merged', `<code>${esc(it.commit.sha)}</code>`, { href: it.commit.url, title: 'Landed commit', attrs: it.commit.url ? EXTERNAL : {} });
  // docs/adr/2026-11-17-0613-a-search-bar-narrows-the-board-as-you-type.md
  // The board search's words: what was typed, lowercased, split on spaces. Something matches when every word appears in
  // one of its fields, any case, a whole key ("T-33") being text like any other.
  const searchWords = (query) => String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  const matchesWords = (words, fields) => {
    const hay = fields.filter(Boolean).join('\n').toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  // A task matches on its title, key and ticket.
  const cardMatches = (it, words) => matchesWords(words, [it.title, it.ref, it.id, it.ticket?.id, ...(it.linear || []).map((l) => l.id)]);
  // The board filter's boxes, in the Show menu's order (docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md,
  // docs/adr/2026-12-04-1107-the-board-filter-is-the-board-menus-show-row.md).
  // The pane's chips use the same list and names. Each names the cards it matches, and a card may match several or none:
  // Action needed a card with an owner action other than its questions, Open questions a card with open questions, Ready
  // a Todo card by its phase, Blocked any blocked card. tone colours its chip.
  const ASKS = new Set([ACTION_KIND.questions, ACTION_KIND.pick]);
  const hasOpenQuestions = (it) => ASKS.has(it.action?.kind) || (it.questions?.state !== 'resolved' && it.questions?.open > 0);
  const FILTER_BOXES = Object.freeze([
    { id: 'action', name: 'Action needed', tone: 'notice', matches: (it) => Boolean(it.action) && !ASKS.has(it.action.kind) },
    { id: 'questions', name: 'Open questions', tone: 'info', matches: hasOpenQuestions },
    { id: 'ready', name: 'Ready', tone: 'success', matches: (it) => it.lane === 'todo' && ['ready', 'staging'].includes(it.phase) && !it.blocked },
    { id: 'blocked', name: 'Blocked', tone: 'notice', matches: (it) => Boolean(it.blocked) },
  ]);
  // off: the unchecked boxes' ids. With none unchecked every card shows; otherwise a card shows only when a checked box
  // matches it, in every lane, so a card no box matches hides.
  const filterHides = (it, off) => off.length > 0 && !FILTER_BOXES.some((box) => !off.includes(box.id) && box.matches(it));
  // The ids to uncheck so the filter shows what the boxes ids name: every other box.
  const filterOnly = (ids) => FILTER_BOXES.map((box) => box.id).filter((id) => !ids.includes(id));
  // How many of items each box matches, by id.
  const filterCounts = (items) => Object.fromEntries(FILTER_BOXES.map((box) => [box.id, items.filter(box.matches).length]));
  // Whether off shows only the box id: every other box unchecked and it not.
  const filterShowsOnly = (off, id) => {
    const want = filterOnly([id]);
    return off.length === want.length && want.every((x) => off.includes(x));
  };
  // What off shows, in the words the board menu's Show row, the line under the board's name and the banner read: All
  // with no box unchecked, else the shown boxes' names in order, or nothing with every box unchecked.
  const filterWords = (off) => (!off.length ? 'All' : FILTER_BOXES.filter((box) => !off.includes(box.id)).map((box) => box.name).join(', ') || 'nothing');
  // text through escape (escText by default), each place a word appears wrapped in <mark>.
  function marked(text, words = [], escape = escText) {
    const s = String(text ?? '');
    if (!words.length) return escape(s);
    const lower = s.toLowerCase();
    const hit = new Array(s.length).fill(false);
    for (const w of words) for (let i = lower.indexOf(w); i >= 0; i = lower.indexOf(w, i + 1)) hit.fill(true, i, i + w.length);
    let out = '';
    for (let i = 0, j; i < s.length; i = j) {
      for (j = i; j < s.length && hit[j] === hit[i];) j++;
      out += hit[i] ? `<mark>${escape(s.slice(i, j))}</mark>` : escape(s.slice(i, j));
    }
    return out;
  }
  // An HTML fragment with each place a word appears in its text wrapped in <mark>, as marked does plain text; a match
  // is within one text run, so one across a tag goes unmarked.
  const markHtml = (html, words = []) => (words.length ? globalThis.BoardUI.mapText(html, (plain) => marked(plain, words, esc)) : html);
  // docs/adr/2026-11-28-2200-every-thread-message-and-new-strip-row-draws-as-markdown.md: a New strip row's text as
  // compact markdown, as its thread message draws, with the board search's marks on the rendered text. ui-markdown.js
  // loads after this file, so markdown is looked up when a row draws.
  // docs/adr/2026-11-30-1500-a-very-long-message-clamps-with-show-more.md: clamped at 8 lines.
  const newMsg = (text, words = []) => globalThis.BoardUI.clamped(`<div class="new-msg md">${markHtml(globalThis.BoardUI.markdown(text, null, { breaks: true }), words)}</div>`, 8);
  const linearChips = (it) => (it.linear || []).map((l) => badge('quiet', esc(l.id), { href: l.url, title: `${l.id} in Linear`, attrs: EXTERNAL })).join('');
  const ticketChip = (it) => !it.ticket ? '' : !it.ticket.url ? badge('quiet', esc(it.ticket.id), { title: `${it.ticket.id} · not from this board’s ticket source` }) : badge('quiet', esc(it.ticket.id), { href: it.ticket.url, title: `${it.ticket.id}${it.ticket.source === 'github' ? ' on GitHub' : ' in Linear'}`, attrs: EXTERNAL });
  // docs/adr/2026-11-17-0300-a-task-with-no-ticket-shows-its-t-n-on-the-badge.md: a card with no ticket is a task, its
  // T-<n> on the quiet badge.
  const taskChip = (it) => badge('quiet', esc(it.ref), { title: `${it.ref} · a task, no ticket` });
  // docs/adr/2026-11-22-0200-a-card-carries-board-only-tags.md: a card's tags as chips right of its ticket badge, two at
  // most, then +N naming the rest in its title. A long name cuts with an ellipsis; its title holds it whole.
  const TAGS_SHOWN = 2;
  // An archived tag (it.archivedTags, the card's tags the board archived) is drawn grey.
  function tagChips(it) {
    const tagChip = (name) => `<span class="tag-chip${(it.archivedTags || []).includes(name) ? ' archived' : ''}" role="button" tabindex="0" data-tag-filter="${esc(name)}" title="${esc(name)}">${esc(name)}</span>`;
    const tags = it.tags || [];
    const rest = tags.slice(TAGS_SHOWN);
    return tags.slice(0, TAGS_SHOWN).map(tagChip).join('') + (rest.length ? `<span class="tag-chip more" title="${esc(rest.join(', '))}">+${rest.length}</span>` : '');
  }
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
  // docs/adr/2026-12-02-1240-tags-and-related-to-share-one-search-add-chip.md
  // SearchAddChip, the open card's row of chips (app-cards.js detail): each chip {value, html, remove, cls?} with a × that
  // takes it off (remove is its label), then + <add>, or, while the row's search is open (search: {typed, hits}), its field in
  // the add chip's place, with the hits under the row. row names the row in app-cards.js ADD_ROWS, which holds what its
  // hits, picks and ×s do.
  function searchAddChip({ row, key, add, label, chips, search }) {
    const at = `"${row}" data-key="${esc(key)}"`;
    const drawn = chips.map((c) => `<span class="add-chip${c.cls ? ` ${c.cls}` : ''}">${c.html}<button type="button" data-chip-remove="${esc(c.value)}" data-add-row=${at} aria-label="${esc(c.remove)}">×</button></span>`);
    const end = !search ? `<button type="button" class="add-open" data-add-open=${at}>+ ${add}</button>`
      : `<span class="add-field"><input type="text" data-add-field=${at} data-own-escape value="${esc(search.typed)}" placeholder="Search" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="${esc(label)}"><button type="button" data-add-cancel aria-label="Close the search">×</button></span><div class="add-hits" role="listbox">${addHits(search.hits)}</div>`;
    return [...drawn, end].join(' ');
  }
  // A search's hits, each {value, html, group?, cls?, off?}, under a heading where the group starts, then its note, red
  // when it is a fault. The hit at hot, the first unless the search says another or -1 for none, is hot: Enter picks it.
  // An off hit is drawn disabled, never hot.
  function addHits({ hits, note, fault, hot = 0 }) {
    return hits.map((h, i) => `${h.group && h.group !== hits[i - 1]?.group ? `<div class="add-group">${h.group}</div>` : ''}<button type="button" role="option" class="add-hit${h.cls ? ` ${h.cls}` : ''}${i === hot && !h.off ? ' hot' : ''}" data-add-pick="${esc(h.value)}"${h.off ? ' disabled' : ''}>${h.html}</button>`).join('')
      + (note ? `<p class="add-note${fault ? ' fault' : ''}">${note}</p>` : '');
  }
  // The open card's Tags row: each tag whole, its name opening the tag's banner (app-search.js showTag), then + Add tag.
  const tagRow = (it, search) => searchAddChip({ row: 'tags', key: it.key, add: 'Add tag', label: `Tag ${it.ref}`, search,
    chips: (it.tags || []).map((t) => ({ value: t, html: `<span role="button" tabindex="0" data-tag-filter="${esc(t)}">${esc(t)}</span>`, remove: `Remove the tag ${t}` })) });
  // The Tags search's hits for the words typed: the board's unarchived tags (boardTags) whose name holds them, leaving out
  // the card's own, each with its count, one named exactly as typed first; then, for a typed name no tag has, New tag, or for an archived tag's name, its
  // Archived row. The rules for a name are board/cards.mjs tagName's, which the board applies.
  const TAG_MAX = 48;
  function tagHits(it, tags, typed) {
    const name = String(typed || '').trim().replace(/\s+/g, ' ');
    const words = searchWords(typed);
    const same = (a, b) => a.toLowerCase() === b.toLowerCase();
    const offered = tags.filter((t) => !t.archived && !(it.tags || []).some((own) => same(own, t.name)));
    const hits = offered.filter((t) => matchesWords(words, [t.name])).sort((a, b) => same(b.name, name) - same(a.name, name))
      .map((t) => ({ value: t.name, html: `<span class="add-name">${marked(t.name, words)}</span><span class="add-count">${t.count}</span>` }));
    const fault = name.includes(',') ? 'A tag takes no comma.' : name.length > TAG_MAX ? `A tag is ${TAG_MAX} characters at most.` : '';
    if (fault) return { hits, note: fault };
    const known = tags.find((t) => same(t.name, name));
    if (known?.archived) hits.push({ value: known.name, cls: 'archived', html: `<span class="add-name">${marked(known.name, words)}</span><span class="add-count">Archived</span>` });
    else if (name && !known) hits.push({ value: name, html: `<span class="add-name">New tag “${esc(name)}”</span>` });
    if (hits.length) return { hits };
    return { hits, note: name ? 'Already on this card.' : tags.some((t) => !t.archived) ? 'No more tags.' : 'No tags on this board yet: type one.' };
  }
  // docs/adr/2026-11-25-0405-the-owner-links-and-unlinks-a-cards-related-to-by-hand.md
  // The open card's Related to row: each linked card as a chip that opens it, then + Add link.
  const relatedRow = (it, search) => searchAddChip({ row: 'related', key: it.key, add: 'Add link', label: `Link ${it.ref} to a card`, search,
    chips: (it.related || []).map((l) => ({ value: l.key, html: globalThis.BoardUI.taskLink(l.key, l.ref, l.lane, { cls: 'card-link' }), remove: `Remove the link to ${l.ref}` })) });
  const LINK_HITS = 8;
  // The Related to search's hits for the words typed: this board's work cards whose key, ticket or title has them
  // (cardMatches), leaving out the card itself and the cards it links, open ones first and then Done, at most LINK_HITS.
  function linkHits(it, items, typed) {
    const words = searchWords(typed);
    if (!words.length) return { hits: [], note: 'Type a key or title.' };
    const { laneRing } = globalThis.BoardUI;
    const linked = new Set([it.key, ...(it.related || []).map((l) => l.key)]);
    const found = items.filter((c) => c.kind === 'work' && !linked.has(c.key) && cardMatches(c, words));
    const hits = [...found.filter((c) => c.lane !== 'done'), ...found.filter((c) => c.lane === 'done')].slice(0, LINK_HITS).map((c) => ({
      value: c.key, group: c.lane === 'done' ? 'Done' : 'Open', cls: c.lane === 'done' ? 'done' : '',
      html: `<span class="link-ref">${marked(c.ref, words)}${laneRing(c.lane)}</span><span class="add-name">${marked(c.title, words)}</span>` }));
    return { hits, note: hits.length ? '' : 'No card matches.' };
  }
  // docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md
  // A condition's pick and its chip's value: what follows UNTIL is the condition's words. A dep never holds a space, so
  // no blocker's key starts with it.
  const UNTIL = 'until ';
  // The open card's Blocked by row: each dep as a chip, a card's opening it with its lane ring, another board's task or a
  // PR linking out and wrapping, then its condition (it.condition) as a chip that wraps, then + Add blocker.
  const blockedRow = (it, search) => searchAddChip({ row: 'blocked', key: it.key, add: 'Add blocker', label: `Block ${it.ref} by`, search,
    chips: [...(it.blockers || []).map((l) => ({ value: l.key, cls: l.url ? 'outside' : '', html: globalThis.BoardUI.taskLink(l.key, l.ref, l.lane, { cls: 'card-link', url: l.url }), remove: `Remove the blocker ${l.ref}` })),
      ...(it.condition ? [{ value: UNTIL, cls: 'cond', html: `<span><span class="word">until</span> ${esc(it.condition)}</span>`, remove: 'Clear the condition' }] : [])] });
  // A PR or another board's task as typed, the forms board/deps.mjs reads: what the board is asked to check.
  const OUTSIDE_REF = /^(?:[\w-]+:[^/\s:#]+\/[^/\s:#]+|(?:[\w.-]+\/[\w.-]+)?#\d+)$/;
  // One word with a # or a route's colon, not yet a ref: it offers no condition.
  const halfRef = (text) => !/\s/.test(text) && (text.includes('#') || /^[\w-]+:[\w./-]*$/.test(text));
  // The keys of the open work cards waiting on key, through any chain of their blockers: none of them can block it.
  function waitersOf(key, items) {
    const waiting = new Set();
    for (let at = [key]; at.length;) {
      const next = items.filter((c) => c.kind === 'work' && c.lane !== 'done' && !waiting.has(c.key) && (c.blockers || []).some((b) => at.includes(b.key)));
      next.forEach((c) => waiting.add(c.key));
      at = next.map((c) => c.key);
    }
    return waiting;
  }
  // How an outside blocker the board checked (cards.mjs checkBlocker) reads under its name.
  const outsideWords = ({ kind, route, ended }) => (kind === 'pr'
    ? (ended ? `Pull request, ${ended} already: it adds as a chip and blocks nothing` : 'Open pull request. Blocks until it merges or closes')
    : (ended ? `Task on ${route}, ${ended} already: it adds as a chip and blocks nothing` : `Task on ${route}. Blocks until it closes`));
  // The Blocked by search's hits for the words typed, grouped: Tasks, this board's work cards as Related to's search
  // finds them, leaving out the card, its blockers and the cards that wait on it; then a PR or another board's task typed
  // whole (a lone number is #<n>), as checked(ref) has the board's answer ({name, kind, route?, ended} or {error}), or
  // null while it is asked; then, for any other words, the condition, last. Enter takes the first task; a found outside
  // blocker only when no task matches; a condition only for two or more words that match no task and replace no
  // condition. A ref, whole or half typed, offers no condition.
  function blockHits(it, items, typed, checked) {
    const text = String(typed || '').trim().replace(/\s+/g, ' ');
    const words = searchWords(text);
    if (!words.length) return { hits: [], note: 'Type a task, #12, owner/repo#12, another board’s route:file/T-5, or what must happen first.' };
    const { laneRing } = globalThis.BoardUI;
    const left = new Set([it.key, ...(it.blockers || []).map((b) => b.key), ...waitersOf(it.key, items)]);
    const found = items.filter((c) => c.kind === 'work' && !left.has(c.key) && cardMatches(c, words));
    const hits = [...found.filter((c) => c.lane !== 'done'), ...found.filter((c) => c.lane === 'done')].slice(0, LINK_HITS).map((c) => ({
      value: c.key, group: 'Tasks', cls: c.lane === 'done' ? 'done' : '',
      html: `<span class="link-ref">${marked(c.ref, words)}${laneRing(c.lane)}</span><span class="add-name">${marked(c.title, words)}</span>` }));
    const ref = OUTSIDE_REF.test(text) ? text : /^\d+$/.test(text) ? `#${text}` : null;
    if (ref) {
      const group = 'Pull request or other board';
      const answer = checked(ref);
      if (!answer) return { hits: [...hits, { value: '', group, off: true, html: `<span class="add-spin"></span><span class="add-name wrap">Checking ${esc(ref)}…</span>` }] };
      if (answer.error) return { hits, note: esc(answer.error), fault: true };
      if ((it.blockers || []).some((b) => b.key === answer.name)) return { hits, note: `${esc(answer.name)} is already on this task.` };
      return { hits: [...hits, { value: answer.name, group, html: `<span class="add-name wrap">${esc(answer.name)}<span class="add-sub">${esc(outsideWords(answer))}</span></span>` }] };
    }
    if (halfRef(text)) return { hits, note: 'Finish it as #12, owner/repo#12 or route:file/T-5.' };
    const has = it.condition;
    hits.push({ value: `${UNTIL}${text}`, group: 'Condition',
      html: `<span class="add-name wrap">${has ? `Replace “until ${esc(has)}” with “until ${esc(text)}”<span class="add-sub">A task holds one condition. Tap to replace it.</span>` : `Blocked until “${esc(text)}”`}</span>` });
    const phrase = words.length > 1;
    return { hits, hot: found.length || (phrase && !has) ? 0 : -1,
      note: !found.length && !phrase ? `No task matches “${esc(text)}”. Enter does nothing here: tap the row to block until that.` : '' };
  }
  // docs/adr/2026-11-12-1400-a-chip-per-pr-reviewer-and-git-approved-waits-for-githubs-decision.md: gray ● pending,
  // orange ● commented, red ✗ changes, green ✓ approved.
  const REVIEW = {
    approved: { tone: 'ready', mark: '✓', label: 'approved' },
    changes: { tone: 'danger', mark: '✗', label: 'asked for changes' },
    commented: { tone: 'notice', mark: '●', label: 'commented' },
    sent: { tone: 'quiet', mark: '●', label: 'sent, not reviewed yet' },
    unsent: { tone: 'quiet', mark: '●', label: 'not sent yet' },
  };
  const reviewAge = (rv) => {
    const days = rv?.since ? Math.floor((Date.now() - new Date(rv.since).getTime()) / 86400000) : 0;
    return days >= 1 ? ` ${days}d` : '';
  };
  // A chip per person on the PR: the card's reviewers, then each other GitHub login that reviewed it, Codex's bot among them.
  function reviewChips(it) {
    const live = it.pr?.state === 'OPEN';
    if (!live && !keeps(it.pr)) return '';
    const mine = (it.reviewers || []).map((r) => {
      const rv = globalThis.BoardUI.record(it.review, r);
      const s = REVIEW[rv?.state || 'unsent'];
      const age = live ? reviewAge(rv).trim() : '';
      return badge(live ? s.tone : 'quiet', `${esc(rv?.github || r)}${age ? ` (${age})` : ''} ${s.mark}`, { title: `${r}${rv?.github ? ` (${rv.github})` : ''}: ${s.label}` });
    });
    const others = (it.otherReviews || []).map(({ github, state }) => {
      const s = REVIEW[state];
      return badge(live ? s.tone : 'quiet', `${esc(github)} ${s.mark}`, { title: `${github} (not a board reviewer): ${s.label}` });
    });
    return [...mine, ...others].join('');
  }
  // docs/adr/2026-10-29-1639-the-lane-follows-who-acts-next.md
  // The card's action as the time line's link to what the owner acts on, which the Next line names: blue "N open items"
  // for questions or a pick, which counts as one, else orange Action needed, a tap that blocks the workflow
  // (docs/adr/2026-11-03-0301-build-on-a-blocked-card-queues-it.md,
  // docs/adr/2026-12-05-1414-questions-alone-read-open-items-not-action-needed.md).
  function actionWords(it) {
    if (!it.action) return '';
    const external = [ACTION_KIND.ready, ACTION_KIND.respond].includes(it.action.kind) ? Object.entries(EXTERNAL).map(([k, v]) => ` ${k}="${esc(v)}"`).join('') : '';
    const open = ASKS.has(it.action.kind);
    const count = it.action.kind === ACTION_KIND.pick ? 1 : it.questions?.open;
    const word = open ? `${count} open item${count === 1 ? '' : 's'}` : 'Action needed';
    return `<a class="card-action${open ? ' card-open-items' : ''}" href="${esc(it.action.url)}" title="${esc(it.action.label)}" aria-label="${esc(`${word}: ${it.action.label}`)}"${external}>${word}</a>${dismissWords(it)}`;
  }
  // docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md
  // A recommended reply's Action needed links the message it answers, and its Dismiss clears it (app-cards.js).
  const dismissWords = (it) => (it.action.kind === ACTION_KIND.respond
    ? `<button type="button" class="ghost icon card-dismiss" data-recommend-dismiss="${esc(it.action.id)}" data-key="${esc(it.key)}" aria-label="Dismiss ${esc(it.action.label)}" title="Dismiss">${globalThis.BoardUI.DISMISS}</button>` : '');
  // The card's open questions beside an owed action: the blue open items link to the first question, which the owed
  // action's Action needed no longer replaces (docs/adr/2026-11-12-0630-action-needed-and-new-messages-get-their-own-row.md).
  function besideOpenWords(it) {
    if (!it.action || ASKS.has(it.action.kind) || !it.questions || it.questions.state === 'resolved' || !(it.questions.open > 0)) return '';
    const n = it.questions.open;
    const word = `${n} open item${n === 1 ? '' : 's'}`;
    const label = `Answer ${n} question${n === 1 ? '' : 's'}`;
    return `<a class="card-action card-open-items" href="${esc(`questions.html#${it.questions.first}`)}" title="${esc(label)}" aria-label="${esc(`${word}: ${label}`)}">${word}</a>`;
  }
  // The server's blocked entry (domain.mjs footerOf): each unfinished dep linking to its card after the lead
  // ("blocked by #53, #54"), then its tail's words
  // (docs/adr/2026-11-05-2358-nothing-waiting-on-the-orchestrator-is-missed.md).
  function blockedWords(e) {
    const refs = e.deps.map((d, i) => globalThis.BoardUI.taskLink(d.key, d.ref, d.lane, { cls: 'card-blocked', lead: i ? '' : e.lead, url: d.url })).join('<span class="sep">, </span>');
    return refs + (e.tail ? `<span class="card-blocked">${esc(e.tail)}</span>` : '');
  }
  const tryWords = (kind) => kind === 'app' ? {
    go: 'Serve', going: 'serving…', done: 'Install', failed: 'serve failed',
    current: 'Nothing new to serve: Install already has this task’s latest push.',
    busy: 'Serving now. The badge turns back into Install when the new build is ready.',
    autoSub: 'The hub serves each task after each push, and main after each merge.',
    saved: (on) => on ? 'Saved. Each push serves its task.' : 'Saved. Tasks wait for your Serve.',
  } : {
    go: 'Serve', going: 'serving…', done: 'Visit', failed: 'serve failed',
    current: 'Nothing new to serve: Visit already shows this task’s latest push.',
    busy: 'Serving now. The badge turns back into Visit when the new server is up.',
    autoSub: 'The hub serves each task after each push, and main after each merge.',
    saved: (on) => on ? 'Saved. Each push serves its task.' : 'Saved. Tasks wait for your Serve.',
  };
  const spinner = '<span class="try-spin" aria-hidden="true"></span>';
  // A web run's try port: on the tailnet beside the page's own name, or on this host when the page is the host's own over
  // http, as it is while the tailnet is off (hub/try.mjs openPort).
  const tryURL = (run) => run.kind === 'web' ? run.port ? `${location.protocol === 'http:' ? 'http://127.0.0.1' : `https://${location.hostname}`}:${run.port}/` : null : run.url;
  function tryOf(it) {
    if (it.lane === 'done') return null;
    const t = it.try || (it.install ? { kind: 'app', state: 'ready', stale: it.install.older, sha: it.install.sha, url: it.install.url } : null);
    const run = t ? { ...t, url: tryURL(t) } : null;
    return it.builder?.kind === BUILDER_KIND.install ? { ...run, kind: run?.kind || 'app', state: 'running' } : run;
  }
  function installState(it) {
    const t = tryOf(it);
    if (!t) return null;
    const words = tryWords(t.kind);
    if (t.state === 'running') return { tone: 'notice', html: spinner + esc(words.going), attrs: { role: 'status' } };
    if (t.state === 'failed') return { tone: 'danger', html: `${esc(words.failed)} ${LINK_ARROW}`, href: `#selectedCard=${encodeURIComponent(it.key)}`,
      title: 'The build script stopped with an error. Tap for its log in the task’s thread.', attrs: { 'data-try-log': it.key } };
    if (t.state !== 'ready' || !t.url) return null;
    return { tone: t.stale ? 'quiet' : 'ready', html: `${esc(words.done)}${t.stale ? ' (stale)' : ''} ${LINK_ARROW}`, href: t.url,
      title: t.sha ? `Built from ${t.sha}${t.stale ? '; the branch has newer commits' : ''}` : null, attrs: t.kind === 'web' ? EXTERNAL : {} };
  }
  function installChip(it) {
    const s = installState(it);
    return s ? badge(s.tone, s.html, { href: s.href, title: s.title, attrs: s.attrs }) : '';
  }
  function installButton(it) {
    const s = installState(it);
    if (!s) return '';
    const attrs = Object.entries({ href: s.href, title: s.title, ...s.attrs }).filter(([, v]) => v != null)
      .map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
    const tag = s.href ? 'a' : 'span';
    return `<${tag} class="install tone-${s.tone}"${attrs}>${s.html}</${tag}>`;
  }
  // A card's Serve / Build, only while the board's Auto-build is off and its branch has changes
  // (docs/adr/2026-11-02-1806-only-the-owner-or-auto-build-starts-a-card-run.md). A website card's serve that is running
  // or up has Kill in its place, Auto serve on or off
  // (docs/adr/2026-11-12-0112-a-card-serve-stays-up-while-its-worktree-does.md).
  function tryButton(it) {
    const t = tryOf(it);
    if (it.kind === 'work' && t?.kind === 'web' && ['running', 'ready'].includes(t.state)) {
      return `<button type="button" data-try-kill="${esc(it.key)}">Kill</button>`;
    }
    if (it.kind !== 'work' || !t?.script || t.autoBuild || !t.changes) return '';
    const words = tryWords(t.kind);
    const reason = t.state === 'running' ? words.busy : t.state === 'ready' && !t.stale ? words.current : '';
    const attrs = reason ? ` aria-disabled="true" title="${esc(reason)}" data-tip="${esc(reason)}"` : '';
    return `<button type="button" data-try="${esc(it.key)}"${attrs}>${t.state === 'failed' && !reason ? 'Retry' : words.go}</button>`;
  }
  const BRANCH = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7"/><path d="M18 10.5c0 4-6 3-11 6"/></svg>';
  // Main's refresh icon on a board with an origin (docs/adr/2026-11-03-1914-a-local-boards-main-pulls-from-origin-on-its-own.md),
  // the header's refresh icon as a ghost button right of the timestamp: it spins while a pull runs or a tap waits on the
  // server, and turns red when the last pull failed, with the reason as a tooltip on hover or a popover that opens when a pull fails
  // (`open`). Visit is left alone: it changes only once Main rebuilds.
  function mainPull(pull, { open = false } = {}) {
    if (!pull) return '';
    const busy = pull.running;
    const failed = !busy && pull.error;
    const label = busy ? 'Pulling main' : failed ? pull.error : 'Pull main now';
    const why = failed ? `<span class="main-pull-why${open ? ' open' : ''}" role="tooltip">${esc(pull.error)}</span>` : '';
    return `<span class="main-pull"><button class="ghost gh-refresh${busy ? ' spinning' : ''}${failed ? ' failed' : ''}" type="button" data-main-pull aria-label="${esc(label)}"${busy ? ' aria-disabled="true"' : ''}>${BoardUI.refreshIcon(14)}</button>${why}</span>`;
  }
  // Main's bar is one row: the name, then the commit with its age and refresh icon, on the left; Updating… or Update
  // failed and Visit on the right. When the left side doesn't fit, the commit group wraps to a second line under the
  // name; the state and Visit stay on line 1. While Main re-serves, or after its new build failed, the old server still
  // serves (main.serving): the bar names its commit and keeps Visit to it, with Updating… or Update failed beside it.
  function mainBar(main, pulling) {
    if (!main) return '';
    const words = tryWords(main.kind);
    const url = tryURL(main);
    const old = main.serving;
    const status = main.state === 'running' ? badge('notice', `${spinner}Updating…`, { attrs: { role: 'status' } })
      : main.state === 'failed' ? badge('danger', 'Update failed', { button: true, attrs: { type: 'button', 'data-main-log': '', 'aria-haspopup': 'dialog' }, title: 'Read main’s build log and retry this tip.' }) : '';
    const visit = (main.state === 'ready' || old) && url ? badge('ready', `${words.done} ${LINK_ARROW}`, { href: url, attrs: main.kind === 'web' ? EXTERNAL : {} }) : '';
    const shown = old || main;
    const repoURL = main.slug ? `https://github.com/${main.slug}` : null;
    const plain = (href, inner) => repoURL ? `<a class="plain-link" href="${esc(href)}"${' target="_blank" rel="noopener"'}>${inner}</a>` : inner;
    return `<div class="tb-main" role="region" aria-label="Main’s version"><div class="tb-main-left"><div class="tb-main-name">${BRANCH}${plain(repoURL, `<span>${esc(main.slug)}</span>`)}</div>`
      + `<div class="tb-main-commit"><span class="tb-main-text"><strong>${esc(main.branch)}</strong>@${plain(`${repoURL}/commit/${shown.sha}`, `<code>${esc(shown.sha)}</code>`)} <span class="muted">${esc(lasted(shown.at))}</span></span>${mainPull(main.pull, pulling)}</div></div><div class="meta">${status}${visit}</div></div>`;
  }
  // The open card's Merge, while the board's auto-merge is off: it confirms, then sends card-merge, waiting while the
  // server records it (app-cards.js), and stays disabled with no spinner (ui.js SENDING) while the session merges it, or
  // the board server lands a card with no PR, and from the tap until a board shows the card left In Review or its merge
  // refused (ui.js pending) (docs/adr/2026-10-29-1752-auto-merge-is-a-board-setting-off-by-default.md,
  // docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md).
  // A blocked card's Merge shows disabled, its tooltip naming what blocks it
  // (docs/adr/2026-11-06-0102-a-block-past-todo-bumps-a-build-and-holds-a-land.md).
  function mergeButton(it) {
    if (it?.mergeBlocked) return `<button class="primary" disabled title="${esc(it.mergeBlocked)}">Merge</button>`;
    if (it?.action?.kind !== ACTION_KIND.merge && !it?.merging) return '';
        // A merging card has no Action needed left, so its action's resolvedByOf is null by then: merging keeps the colour it gave.
    return `<button class="${it.merging || BoardUI.resolvedByOf(it.action) === BUTTON.merge ? 'resolves' : 'primary'}" data-confirm="merge" data-key="${esc(it.key)}"${it.merging ? BoardUI.SENDING : ''}>Merge</button>`;
  }
  // A builder reads "starting" until its first status line, from the Implement tap or the session's dispatch on, and
  // ends with how long ago that line was set. One whose process is gone leads with stopped; one whose live process
  // is silent keeps its words and colour (domain.mjs builderOf; docs/adr/2026-11-05-0410-a-card-status-word-comes-from-a-signal-the-board-checks.md).
  // One the orchestrator stopped reads the stop's words and how long ago it stopped
  // (docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md).
  const builderLine = (b) => withCount(b.words, b.stopped ? b.silentSince : b.at);
  // Five bars at the end of an In Progress card's time row: reached phases filled, a running one marked. The phases are
  // store.mjs PHASES (docs/adr/2026-11-03-0128-a-builder-status-line-is-a-phase-and-a-short-detail.md,
  // docs/adr/2026-11-03-1519-a-building-cards-phase-bars-end-its-time-row.md).
  const BUILD_PHASES = PHASES.progress;
  const stepWords = (phase) => `step ${BUILD_PHASES.indexOf(phase) + 1} of ${BUILD_PHASES.length}`;
  const ALL_DONE = `all ${BUILD_PHASES.length} steps done`;
  // A card's progress bar (ui-progress-bar.js), In Progress's phase, or null off In Progress and on a card only a planner
  // works on: how many phases it reached, which of them is running, whether it dims because the card waits on something
  // other than a builder (its questions, a blocker or queue, a reopening), its build is stale or paused, and its label. An install
  // is no build: its card keeps the phase its build reached, undimmed
  // (docs/adr/2026-11-03-2024-every-in-progress-card-shows-its-phase-bars.md, docs/adr/2026-11-11-1200-every-lane-has-phases.md).
  function phaseStrip(it) {
    if (it.lane !== 'progress' || it.builder?.planner) return null;
    const all = BUILD_PHASES.length;
    // Orchestrator review is the checking phase, before landing (docs/adr/2026-11-04-2130-the-hub-launches-every-agent-from-the-card.md).
    const checking = BUILD_PHASES.indexOf('checking');
    if (it.waitsOn === 'checking') return { count: all, done: checking + 1, now: checking, label: `Orchestrator review, ${stepWords('checking')}` };
    const asking = it.action?.kind === ACTION_KIND.questions || it.action?.kind === ACTION_KIND.pick;
    const answers = asking ? ', waiting on your answers' : '';
    const name = (phase) => `${phase[0].toUpperCase()}${phase.slice(1)}`;
    if (it.builder && it.builder.kind !== BUILDER_KIND.install) {
      const done = BUILD_PHASES.indexOf(it.builder.phase) + 1;
      return { count: all, done, now: done ? done - 1 : undefined, dim: asking || Boolean(it.builder.pause?.paused), label: `${done ? `${name(it.builder.phase)}, ${stepWords(it.builder.phase)}` : 'Starting, no step yet'}${answers}` };
    }
    const dim = !it.builder || asking;
    if (it.reopened) return { count: all, done: all, dim, label: `Reopened, ${ALL_DONE}${answers}` };
    const done = BUILD_PHASES.indexOf(it.reachedPhase) + 1;
    const label = done ? `Stopped at ${it.reachedPhase}, ${stepWords(it.reachedPhase)}` : 'No step yet';
    return { count: all, done, dim, label: `${label}${answers}` };
  }
  // What the bars do when a card's done count goes from prev to next across redraws, null or undefined meaning no
  // strip (docs/adr/2026-11-03-1850-the-phase-bars-animate-as-a-build-starts-advances-and-ends.md).
  function phaseMotion(prev, next) {
    const had = typeof prev === 'number';
    const has = typeof next === 'number';
    if (had !== has) return has ? 'enter' : 'leave';
    return has && next > prev ? 'fill' : null;
  }
  // A run's status line takes its card's lane colour (style.css): grey in Todo, the phase-bar orange in In Progress, blue in
  // In Review (docs/adr/2026-11-06-0145-every-run-takes-its-lanes-colour.md). A Done card's line keeps the plain orange.
  const tone = (it) => (['todo', 'progress', 'review'].includes(it.lane) ? ` in-${it.lane}` : '');
  const DOT = globalThis.BoardUI.WORKING_DOT;
  // The wait a card shows (domain.mjs shownWait): its first, but for a PR comment's.
  const shownWait = (it) => (it.waits?.[0]?.kind === 'pr-comment' ? null : it.waits?.[0] || null);
  // docs/adr/2026-12-02-0137-thinking-shows-only-while-the-sessions-turn-holds-the-wait.md: a card idle on the
  // orchestrator (domain.mjs orchestratorWaitsOf) reads thinking while the session's current turn holds one of its waits,
  // from its first pickup there (working, workingSince), and waiting for orchestrator otherwise, with how long it waited.
  function orchestratorStatus(it) {
    if (it.working) return `<div class="line3 sub agent">${thinkingLine(it.workingSince)}</div>`;
    return `<div class="line3 sub agent${tone(it)} waiting-gray">${esc(withCount('waiting for orchestrator', shownWait(it).since))}</div>`;
  }
  // docs/adr/2026-11-14-0725-one-land-step-decides-a-verified-cards-land.md
  // A verified card's land step (domain.mjs landStep) in its words: a fault or a gone worktree in red, a hold, a block or
  // an open question in grey, a lander starting or running in its lane's colour with the dot.
  function landStatus(it) {
    const { step, words } = it.land;
    if (step === 'fault' || step === 'worktree-gone') return `<div class="line3 sub refused">${escText(words)}</div>`;
    if (step === 'held' || step === 'blocked' || step === 'asking') return `<div class="line3 sub agent waiting-gray">${escText(words)}</div>`;
    return `<div class="line3 sub agent${tone(it)}">${DOT}${escText(words)}</div>`;
  }
  // docs/adr/2026-11-06-1252-stale-is-automatic-stalled-is-the-orchestrators-flag.md
  // A stale build's status line and bars keep their lane colour: stale shows only as the footer word. One the
  // orchestrator stopped has no dot.
  function builderStatus(it) {
    // A failed land (domain.mjs builderOf landingOf) reads red until the builder's next line.
    if (it.builder.loggedOut || it.builder.failed) return `<div class="line3 sub refused">${esc(builderLine(it.builder))}</div>`;
    const classes = `line3 sub agent${it.builder.planner ? ' planner' : ''}${tone(it)}`;
    if (it.builder.stopped) return `<div class="${classes}">${esc(builderLine(it.builder))}</div>`;
    return `<div class="${classes}">${DOT}${esc(builderLine(it.builder))}</div>`;
  }
  // docs/adr/2026-12-04-1930-a-busy-host-hold-draws-as-the-cards-live-status-line.md
  // A build only the busy host holds (domain.mjs busyHolds) reads its hold as the live status line, in orange, counting
  // from when the hold began, with no dot since nothing runs.
  const busyStatus = (hold) => `<div class="line3 sub agent">${globalThis.BoardUI.counted('busy-hold', hold.words, hold.since, '')}</div>`;
  const unreadCount = (othersAt, seenAt) => (seenAt ? (othersAt || []).filter((t) => String(t) > seenAt).length : 0);
  // When a block or a pause ends, as a card reads it: the time today, the weekday within six days, else the date
  // (docs/adr/2026-11-02-1727-a-card-can-be-held-until-a-time.md).
  function heldUntilWords(iso, now = new Date()) {
    const d = new Date(iso);
    const midnight = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((midnight(d) - midnight(now)) / 86400000);
    if (days === 0) return clock(d);
    if (days > 0 && days < 7) return `${d.toLocaleDateString([], { weekday: 'short' })} ${clock(d)}`;
    return `${d.toLocaleDateString([], { month: 'numeric', day: 'numeric' })}, ${clock(d)}`;
  }
  // docs/adr/2026-11-15-2230-the-owners-hold-is-a-block.md: the owner's block reads blocked, or blocked until its time
  // (formatted on this device), in grey, ahead of what else blocks the card (blockedWords).
  function ownerBlockWords(e) {
    const d = e.until && new Date(e.until);
    const title = !d ? 'Blocked until you unblock it.'
      : `Blocked until ${d.toLocaleDateString([], { weekday: 'short', month: 'numeric', day: 'numeric' })}, ${clock(d)}. ${e.then}`;
    return `<span class="card-owner-block" title="${esc(title)}">${esc(d ? `blocked until ${heldUntilWords(e.until)}` : 'blocked')}</span>`;
  }
  // docs/adr/2026-11-11-1200-every-lane-has-phases.md
  // A Todo, In Review or Done card's phase as a word: blue for a New card, grey while a planner or machine waits
  // (discussing, grilling, prototyping, researching), orange while it waits on the owner, green once it can go and purple once merged.
  // In Progress shows its phase only as its progress bar, and In Review only draft or stale: its reviewer chips and
  // Next line say what else it waits on. The word shows whether the card is blocked or not; those words follow it.
  const PHASE_LOOK = {
    new: ['new', 'info'], discussing: ['discussing', 'quiet'], grilling: ['grilling', 'quiet'], prototyping: ['prototyping', 'quiet'], researching: ['researching', 'quiet'], staging: ['staged', 'notice'], ready: ['ready', 'success'],
    draft: ['draft', 'quiet'], stale: ['stale', 'quiet'],
    merged: ['merged', 'merged'], closed: ['closed', 'quiet'],
  };
  function phaseWord(it) {
    const look = PHASE_LOOK[it.phase];
    if (it.kind !== 'work' || it.lane === 'progress' || !look) return '';
    const [word, tone] = look;
    return `<span class="card-phase ph-${tone}">${word}</span>`;
  }
  // docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md
  // A paused build's word and cause, which stand in for the block that caused it: "pausing · blocked by #61" in
  // orange while its builder runs on to its stopping point, then "paused · blocked by #61" in grey.
  // A card's footer words, each drawn by its kind from the entry the server sends (domain.mjs footerOf).
  const footerWord = (e) => ({
    'owner-block': ownerBlockWords,
    blocked: blockedWords,
    stale: (x) => `<span class="card-stale">${esc(x.words)}</span>`,
    pause: (x) => `<span class="card-${x.paused ? 'paused' : 'pausing'}">${esc(x.words)}</span>`,
  })[e.kind](e);
  // A card's last two rows. The footer: when the card came into its lane (domain.mjs laneSince), then its phase word
  // (phaseWord),
  // then the server's footer words (footerWord), then an In Progress card's phase bars
  // (docs/adr/2026-11-03-1519-a-building-cards-phase-bars-end-its-time-row.md). The row under it, drawn only when it has
  // something, in bold: Action needed in orange or the open items in blue, then the unread messages in blue, new
  // questions counting as one (app-cards.js takes the count away when the card opens), then stalled in red, rightmost
  // (docs/adr/2026-11-06-1252-stale-is-automatic-stalled-is-the-orchestrators-flag.md,
  // docs/adr/2026-11-04-0247-a-builder-asks-the-orchestrator-mid-build.md,
  // docs/adr/2026-11-12-0630-action-needed-and-new-messages-get-their-own-row.md).
  const SEP = '<span class="sep"> · </span>';
  // A message of this browser's outbox failed to send (ui-snapshot.js tapped); app-threads.js scrolls to its Retry on a tap
  // (docs/adr/2026-11-23-1600-a-thread-message-that-failed-to-send-flags-its-card-in-red.md).
  const NOT_SENT = '<span class="card-not-sent" data-not-sent title="A message of yours didn’t send. Tap to see it.">not sent</span>';
  const newWords = (n, word) => n && `${n} new ${word}${n === 1 ? '' : 's'}`;
  function timeLine(it, unread, bars) {
    const iso = it.laneSince;
    const footer = [iso && `<time datetime="${esc(iso)}">${esc(cardTime(iso))}</time>`, phaseWord(it), ...(it.footer || []).map(footerWord), bars].filter(Boolean);
    const news = newWords(unread, 'message');
    // An owed action's Action needed drops to a line of its own under open items or new messages, else leads the row.
    const asks = it.action && ASKS.has(it.action.kind);
    const open = asks ? actionWords(it) : besideOpenWords(it);
    const owed = it.action && !asks ? actionWords(it) : '';
    const below = (open || news) && owed;
    const alert = [open || (!below && owed), news && `<span class="card-unread">${news}</span>`, it.notSent && NOT_SENT, it.stalled && '<span class="card-stalled">stalled</span>', it.plannerQueued && PAUSED].filter(Boolean);
    return [footer.length && `<div class="line6 sub card-time">${footer.join(SEP)}</div>`,
      alert.length && `<div class="line6 sub card-alert">${alert.join(SEP)}</div>`,
      below && `<div class="line6 sub card-alert">${owed}</div>`].filter(Boolean).join('');
  }
  // The Block sheet's picker (app-cards.js): /api/board's holdChoices, the chips hub/duration.mjs shares with Snooze and
  // Pause hub, then Custom. Its .hub-view root takes hub.css's duration picker rules, which view-hub-settings.js
  // durationPicker's markup also uses. Each chip's length (ms, null for Forever) is worded as when it would end if picked
  // at `now`, here rather than on the server, so the board's version doesn't change with the clock
  // (docs/adr/2026-11-04-0128-the-board-download-leaves-out-resolved-questions.md).
  const holdUntil = (c, now) => (c.ms === null ? 'until you unblock it' :`until ${heldUntilWords(new Date(now.getTime() + c.ms), now)}`);
  function holdPicker(key, choices, now = new Date()) {
    const chips = choices.map((c) => `<button type="button" class="btn quiet" data-hold-for="${esc(key)}" value="${esc(c.value)}" aria-label="${esc(`${c.label}, ${holdUntil(c, now)}`)}">${esc(c.label)}</button>`).join('');
    return `<div class="hub-view"><div class="dur-chips" role="group" aria-labelledby="holdTitle"><div class="dur-choices">${chips}</div>`
      + `<div class="dur-custom"><span class="btn quiet" aria-hidden="true">Custom</span><input type="datetime-local" data-hold-at="${esc(key)}" required aria-label="Custom block until a date and time"></div></div></div>`;
  }
  // A card's top right holds one bare orange glyph for the owner's next, before its "…", following the card's action (the
  // action flag): Implement while the orchestrator's offer is open (the action is Tap Implement), which confirms, then sends
  // the card's build (app-cards.js confirmTap); else Done's check when the action is close (its owner step or a published
  // release among them, docs/adr/2026-11-28-2345-a-done-wait-is-a-close-action.md), which confirms, then sends card-done
  // (docs/adr/2026-11-04-0158-a-card-whose-code-landed-stays-in-review-while-an-owner-step-remains.md,
  // docs/adr/2026-11-24-2330-a-cards-top-right-offers-the-owners-next-in-one-tap.md).
  const glyph = (path) => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  const CHECK = glyph('<path d="M20 6 9 17l-5-5"/>');
  const IMPLEMENT = glyph('<path d="M8 5v14l11-7z"/>');
  const ownerNext = (it) => {
    const sending = (act) => (it.sending?.includes(act) ? BoardUI.SENDING : '');
    const button = (attrs, label, title, icon) => `<button type="button" class="ghost icon owner-done" ${attrs} aria-label="${label}" title="${esc(title)}">${icon}</button>`;
    // A tapped action the page cleared while its tap sends (ui-snapshot.js tapped) keeps its glyph, disabled.
    const action = it.action ?? it.resolved;
    if (action?.kind === ACTION_KIND.implement) return button(`data-confirm="implement" data-key="${esc(it.key)}"${sending('build')}`, 'Implement', 'Implement', IMPLEMENT);
    if (action?.kind === ACTION_KIND.close) return button(`data-confirm="finish" data-key="${esc(it.key)}"${sending('finish')}`, 'Done', action.step ? `Done: ${action.step}` : it.release?.state === 'published' ? `Done: published ${it.release.version}` : 'Done', CHECK);
    return '';
  };

  // docs/adr/2026-11-17-1100-a-cards-menu-narrows-the-board-to-its-chain.md
  // A card's links, both ways (domain.mjs linkCards): its Parent and Children, which carry follow-ups, its Related to,
  // the cards it waits on (blockers) and the cards it blocks.
  const linksOf = (it) => [it.parent, ...(it.children || []), ...(it.related || []), ...(it.blockers || []), ...(it.blocks || [])].filter(Boolean).map((l) => l.key);
  const hasLinks = (it) => linksOf(it).length > 0;
  // The keys of root's chain, root included: its direct links, one hop. byKey maps a key to the card held; a link to a
  // card not held is in the chain.
  function linkedKeys(byKey, root) {
    const card = byKey.get(root);
    return new Set([root, ...(card ? linksOf(card) : [])]);
  }
  // The "…" at a card's top right, opening its menu (cardMenu), filled orange while the card is bumped; a card whose menu
  // would be empty has none.
  const DOTS = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
  const moreButton = (it) => `<button type="button" class="ghost icon card-more${it.bumpedAt ? ' bumped' : ''}" data-card-menu="${esc(it.key)}" aria-haspopup="menu" aria-expanded="false" aria-label="More" title="${it.bumpedAt ? 'Bumped · More' : 'More'}">${DOTS}</button>`;
  // docs/adr/2026-11-26-2300-a-bell-on-a-card-pushes-at-every-stage-of-its-task.md
  // A task's reminder (its remindWhen) as a lit bell on its card row, before the "…": blue and filled, labelled with the
  // one event an orchestrator's reminder waits on, bare for the owner's bell (every-stage), which pushes at every stage. Its
  // tap (app-cards.js) sends card-bell {key, on: false}, taking off whichever it is. A card with none draws no bell.
  const BELL = globalThis.BoardUI.iconText('bell', 'current', '');
  const BELL_EVENTS = { done: "when it's done", 'needs-you': 'when it needs you' };
  const bellButton = (it) => {
    if (!it.remindWhen) return '';
    const label = BELL_EVENTS[it.remindWhen];
    const words = `Bell on${label ? ` · ${label}` : ''} · tap to cancel`;
    return `<button type="button" class="ghost icon card-bell" data-card-bell="${esc(it.key)}" data-on aria-label="${esc(words)}" title="${esc(words)}">${BELL}${label ? `<span class="card-bell-label">${esc(label)}</span>` : ''}</button>`;
  };
  // The menu's Notify me sets the owner's bell on a card not Done; on a card with a reminder it reads checked, Stop
  // notifying me, and takes it off as the lit bell does.
  const bellItem = (it) => {
    if (it.lane === 'done' && !it.remindWhen) return '';
    const on = Boolean(it.remindWhen);
    return `<button type="button" role="${on ? 'menuitemcheckbox' : 'menuitem'}"${on ? ' aria-checked="true"' : ''} data-card-bell="${esc(it.key)}"${on ? ' data-on' : ''}>${BELL}<span>${on ? 'Stop notifying me' : 'Notify me'}</span></button>`;
  };
  // A card's menu (app-cards.js opens it): Bump or Unbump when it can be bumped, Notify me or Stop notifying me
  // (bellItem), then Linked when it has links, which narrows the board to its chain (app-search.js showLinked).
  const LINK = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
  // While the board is narrowed to this card's chain (narrowed is app-search.js linkedTo), the item reads on and its
  // tap ends the narrowing, as Unbump undoes Bump.
  const linkedItem = (key, narrowed) => {
    const on = narrowed?.key === key;
    return `<button type="button" role="${on ? 'menuitemcheckbox' : 'menuitem'}"${on ? ' aria-checked="true"' : ''} data-linked="${esc(key)}"${on ? ' data-on' : ''}>${LINK}<span>Linked</span></button>`;
  };
  function cardMenu(it, narrowed = null) {
    const bump = it.bumpable ? cardBumpItem(it.key, Boolean(it.bumpedAt), it.sending?.includes('bump')) : '';
    return bump + bellItem(it) + (hasLinks(it) ? linkedItem(it.key, narrowed) : '');
  }
  function cardActions(it) {
    const buttons = ownerNext(it) + bellButton(it) + (cardMenu(it) ? moreButton(it) : '');
    return `<div class="ask-actions">${buttons}</div>`;
  }

  // docs/adr/2026-11-12-0228-new-asks-sit-in-a-new-strip-above-the-lanes.md
  // The New strip above the lanes. Its entries: each ask the orchestrator has yet to ingest (a card still isNew, which
  // no lane draws), and each one ingested since its card was last read, into a card of its own (the card's ingested) or
  // added to another card (the board's merges). Oldest sent first. seen is each card's read mark (app-core.js).
  // docs/adr/2026-11-15-0200-a-board-asks-another-board-and-its-orchestrator-answers.md: also each question another
  // board asked this one until its orchestrator answers it (the board's boardAsks, domain.mjs newBoardAsks).
  const unreadSince = (seen, key, at) => String(at) > String(seen[key] || '');
  function newEntries(d, seen) {
    const asks = d.items.filter((it) => it.isNew).map((it) => ({ id: it.ask.eventId, key: it.key, ref: it.ref, sent: it.created, ask: it.ask, text: it.ask.text, note: it.ask.note, files: it.ask.files, asked: it.ask.asked, by: it.ask.by }));
    const made = d.items.filter((it) => it.ingested && unreadSince(seen, it.key, it.ingested.at))
      .map((it) => ({ id: it.fromAsk, key: it.key, sent: it.created, at: it.ingested.at, text: it.ingested.text, files: it.ingested.files, asked: it.ingested.asked, by: it.ingested.by, made: it, lane: it.lane }));
    const added = (d.merges || []).filter((m) => unreadSince(seen, m.key, m.at))
      .map((m) => ({ id: m.id, key: m.key, sent: m.askedAt, at: m.at, text: m.message, files: m.files, into: m, lane: d.items.find((it) => it.key === m.key)?.lane }));
    const questions = (d.boardAsks || []).map((q) => ({ id: q.id, sent: q.sent, text: q.text, question: q }));
    return [...asks, ...made, ...added, ...questions].sort((a, b) => String(a.sent).localeCompare(String(b.sent)));
  }
  // docs/adr/2026-11-07-0115-the-orchestrator-sorts-new-tasks-itself.md: an ask reads a grey "waiting…" (below), its
  // dot still, until the orchestrator picks it up (the watcher's or the PostToolUse hook's working mark), then
  // "thinking…", the owner's word, while the orchestrator triages it. Another board's question reads a grey
  // "waiting…" until then.
  const PICKUP_WAIT = `<span class="pickup-wait">waiting…</span>`;
  const THINKING = `<span class="new-thinking">${DOT}thinking…</span>`;
  const thinking = (since) => (since ? globalThis.BoardUI.counted('new-thinking', 'thinking…', since) : THINKING);
  // docs/adr/2026-11-15-0730-a-new-task-is-triaged-in-one-command-before-it-is-investigated.md: a New task waiting for
  // pick-up reads a grey "waiting…", its dot still, counting up from when it was asked through the shared duration.
  const pickupWait = (askedAt, word = 'waiting…') => globalThis.BoardUI.counted('pickup-wait', word, askedAt, '');
  // A handed ask's source line links the card it came from
  // (docs/adr/2026-11-14-2340-handoff-moves-a-ticket-to-another-board-and-leaves-a-pointer.md). On a New board whose
  // orchestrator hasn't joined yet, a waiting ask reads waiting for the orchestrator (state starting, domain.mjs withHub;
  // docs/adr/2026-11-17-0254-a-new-board-opens-empty-while-its-orchestrator-starts.md).
  const askWait = (ask) => (ask.state === 'starting' ? pickupWait(ask.askedAt, 'waiting for the orchestrator') : ask.state === 'waiting' && pickupWait(ask.askedAt));
  const askLine = (ask) => [ask.from && `<a class="new-source" href="${esc(ask.from.link)}">From ${esc(ask.from.words)}</a>`, ask.edited && 'Edited', ask.state === 'working' ? thinking(ask.since) : askWait(ask)].filter(Boolean).join(' · ');
  // An entry waiting or thinking deletes its ask; an ingested one links to its card, the link blue in its grey footer,
  // and dismisses with no confirm. The link and Dismiss both read the card up to the ingest (app-asks.js), so following
  // the link clears the entry too.
  const cardHref = (key) => `#selectedCard=${encodeURIComponent(key)}`;
  const readsAt = (e) => `data-dismiss-new="${esc(e.key)}" data-at="${esc(e.at)}"`;
  // A New entry's footer opens with its time, as a thread message's does (ui-threads.js msgFooter), then the state words.
  const newTime = (iso) => `<span class="new-time">${esc(globalThis.BoardUI.time(iso))}</span>`;
  // docs/adr/2026-12-04-1501-the-new-task-button-knocks-while-a-board-has-no-open-tasks.md
  // Whether the board d, with the New strip's unsent rows (app-threads.js unsentAsks), has no open task: every card is
  // Done, none is a New ask, and no New task waits to reach the board.
  const noOpenTasks = (d, unsent) => d.items.every((it) => it.lane === 'done' && !it.isNew) && !unsent.some((e) => e.task);

  // docs/adr/2026-11-14-2350-a-new-task-shows-at-once-in-the-new-strip-as-sending.md: a task the page hasn't sent yet
  // (app-threads.js unsentAsks) reads its request's words (e.status) when it has one, then sending…, or not sent with
  // Retry and X, as a thread message's footer does, with
  // no delete. Its files still uploading or failed (e.uploads, attach.js's list under the box send:<send id>)
  // draw as upload tiles in a [data-uploads] box, whose X attach.js reads
  // (docs/adr/2026-11-15-0040-a-new-tasks-media-shows-as-thumbnails-and-sends-atomically.md).
  function newEntry(e, words = []) {
    // Another board's question: who asked, linking the asking task, then waiting… or thinking… as an ask reads; no
    // delete, as the orchestrator answers it. A task on another of the owner's hubs opens in a tab of its own.
    if (e.question) {
      const q = e.question;
      const away = /^https:/.test(q.from.link) ? ' target="_blank" rel="noopener"' : '';
      const line = [`<a class="new-source" href="${esc(q.from.link)}"${away}>Asked from ${esc(q.from.words)}</a>`, q.state === 'working' ? thinking(q.since) : PICKUP_WAIT].join(' · ');
      return `<div class="new-entry new-question" data-new="${esc(e.id)}">${newMsg(e.text, words)}<div class="new-line sub">${newTime(e.sent)} · ${line}</div></div>`;
    }
    // An ask being deleted (e.deleting, app-threads.js deletingIn) has no trash, its Delete's state after its time.
    const deleting = e.deleting && globalThis.BoardUI.deletingLine(e.deleting);
    if (e.unsent) {
      const files = globalThis.BoardUI.sentFiles(e.files, e.uploads);
      const trash = e.withdraw && !deleting ? `<div class="ask-actions">${withdrawButton(e.id)}</div>` : '';
      const status = e.status && `<span class="foot-status">${globalThis.BoardUI.statusMark(e.status)}${esc(e.status)}</span>`;
      return `<div class="new-entry" data-new="${esc(e.id)}" data-send="${esc(e.id)}">${trash}${newMsg(e.text, words)}${files}<div class="new-line sub">${[newTime(e.sent), status, deleting || globalThis.BoardUI.pickUp(e.unsent)].filter(Boolean).join(' · ')}</div></div>`;
    }
    const done = e.made || e.into;
    const actions = done ? `<button type="button" class="ghost icon new-dismiss" ${readsAt(e)} aria-label="Dismiss" title="Dismiss">${globalThis.BoardUI.DISMISS}</button>`
      : deleting ? '' : withdrawButton(e.id);
    const line = e.made ? `<a class="new-link" href="${cardHref(e.key)}" ${readsAt(e)}>Ticket created: <b>${esc(e.made.ref)}</b>${globalThis.BoardUI.laneRing(e.lane)}</a>`
      : e.into ? `<a class="new-link" href="${cardHref(e.key)}" ${readsAt(e)}>Added to <b>${esc(e.into.ref)}</b>${globalThis.BoardUI.laneRing(e.lane)}</a>`
      : deleting || askLine(e.ask);
    const body = `${newMsg(e.text, words)}${e.note ? `<blockquote class="quote new-note">${esc(e.note)}</blockquote>` : ''}${globalThis.BoardUI.attachments(e.files)}`;
    return `<div class="new-entry" data-new="${esc(e.id)}" data-key="${esc(e.key)}"><div class="ask-actions">${actions}</div>${body}<div class="new-line sub">${[newTime(e.sent), e.by && `<span class="new-by">${esc(e.by)}</span>`, line].filter(Boolean).join(' · ')}</div></div>`;
  }
  // docs/adr/2026-11-12-2345-a-haiku-router-files-each-incoming-request-on-a-board.md
  // A hub Routed row (hub/router.mjs routedRows), drawn as a New entry: a blue link to the card it
  // became, was added to, or a later ask move sent it to, then a muted line with who sent it, from where, when and the
  // router's reason. One still queued reads waiting…, with no X. A routed row has the board's X, with no confirm, and its
  // links dismiss it too (view-hub.js), as a board's New entry does (newEntry, above).
  const VIA = { slack: 'Slack' };
  const dismissRow = (id) => `data-dismiss-row="${esc(id)}"`;
  const rowActions = (id) => `<div class="ask-actions"><button type="button" class="ghost icon new-dismiss" ${dismissRow(id)} aria-label="Dismiss" title="Dismiss">${globalThis.BoardUI.DISMISS}</button></div>`;
  // docs/adr/2026-11-21-2300-each-board-takes-a-routed-ask-or-passes-it-down-haikus-ranking.md: one its board hasn't
  // taken reads an orange "Trying /<board>…", with no X, each board that passed it a muted line under it. One no board
  // took (unplaced) reads Answered by Haiku, or Haiku is answering… until it does, or the red fault when it can't; then
  // the passes (folded to a count past two), Haiku's answer in a blue reply block, that it went to the Slack thread too,
  // and a board picker that puts it on a board (view-hub.js). One the owner placed links where it went.
  const who = (r) => esc([r.by, VIA[r.via] || r.via].filter(Boolean).join(' · '));
  const passEach = (p) => `<b>/${esc(p.route)}:</b> ${esc(p.reason)}`;
  function passes(passed) {
    if (passed.length > 2) return `<details class="routed-passes"><summary>No board took this · ${passed.length} passed</summary><ul>${passed.map((p) => `<li>${passEach(p)}</li>`).join('')}</ul></details>`;
    return `<div class="routed-pass"><span class="routed-nobody">No board took this</span>${passed.map((p) => ` · ${passEach(p)}`).join('')}</div>`;
  }
  function unplacedEntry(r) {
    const a = r.answer;
    const state = a ? 'Answered by Haiku' : r.answerError ? `<span class="routed-fault">Haiku couldn't answer: ${esc(r.answerError)}</span>` : `<span class="routed-trying">${DOT}Haiku is answering…</span>`;
    const reply = a ? `<div class="routed-reply"><div class="routed-reply-from">Router · Haiku</div><p>${esc(a.text)}</p></div>` : '';
    const slack = !a ? '' : a.slack ? (r.link ? `<a class="routed-slack" href="${esc(r.link)}" target="_blank" rel="noopener">Answer also posted in its Slack thread</a>` : '<span class="routed-slack">Answer also posted in its Slack thread</span>')
      : a.slackError ? `<div class="routed-fault">Couldn't post the answer in its Slack thread: ${esc(a.slackError)}</div>` : '';
    const place = `<select class="routed-place" data-place-row="${esc(r.id)}" aria-label="Put on a board"><option value="" selected disabled>Put on a board…</option>${(r.places || []).map((p) => `<option value="${esc(p.route)}">/${esc(p.route)}</option>`).join('')}</select>`;
    return `<div class="new-entry" data-new="${esc(r.id)}">${rowActions(r.id)}${newMsg(r.text)}<div class="new-line sub${a ? ' new-done' : ''}">${newTime(r.at)} · ${state}</div>`
      + `${passes(r.passed || [])}${reply}<div class="routed-actions">${place}${slack}</div><div class="new-line sub new-why">${who(r)}</div></div>`;
  }
  function routedEntry(r) {
    if (r.asked) return askedEntry(r);
    if (r.unplaced) return unplacedEntry(r);
    const to = r.moved || r.to;
    const words = r.moved ? 'Moved to' : r.placed ? 'Placed on' : to?.into ? 'Added to' : 'Routed to';
    const quiet = r.waiting || r.trying;
    const line = r.waiting ? PICKUP_WAIT
      : r.trying ? `<span class="routed-trying">${DOT}Trying /${esc(to.route)}…</span>`
      : `<a class="new-link" href="${esc(to.href)}" ${dismissRow(r.id)}>${words} <b>/${esc(to.route)}${to.ref ? ` ${esc(to.ref)}` : ''}</b>${to.title ? ` · ${esc(to.title)}` : ''}</a>`;
    const why = r.waiting ? '' : r.moved ? ` — was routed to /${r.to.route}: ${r.reason}` : ` — ${r.reason}`;
    const passedLines = r.trying ? (r.passed || []).map((p) => `<div class="routed-pass"><b>/${esc(p.route)}</b> passed: ${esc(p.reason)}</div>`).join('') : '';
    return `<div class="new-entry" data-new="${esc(r.id)}">${quiet ? '' : rowActions(r.id)}${newMsg(r.text)}<div class="new-line sub${quiet ? '' : ' new-done'}">${newTime(r.at)} · ${line}</div>`
      + `${passedLines}<div class="new-line sub new-why">${who(r)}${esc(why)}</div></div>`;
  }
  // An incoming board ask (router.mjs askedRows): a link to its entry on the answering board, then queued, or Answered
  // linking the asking card, where the answer landed; a muted line names the asking board and card. Once answered it has
  // the X, and both links dismiss it.
  function askedEntry(r) {
    const { from, to, answered } = r.asked;
    const mark = answered ? ` ${dismissRow(r.id)}` : '';
    const state = !answered ? 'queued' : answered.href ? `<a class="new-link" href="${esc(answered.href)}"${mark}>Answered</a>` : 'Answered';
    return `<div class="new-entry" data-new="${esc(r.id)}">${answered ? rowActions(r.id) : ''}${newMsg(r.text)}<div class="new-line sub${answered ? ' new-done' : ''}">${newTime(r.at)} · <a class="new-link" href="${esc(to.href)}"${mark}>Asked <b>/${esc(to.route)}</b></a> · ${state}</div>`
      + `<div class="new-line sub new-why">${esc(`/${from.route}${from.ref ? ` ${from.ref}` : ''} · board ask`)}</div></div>`;
  }
  // docs/adr/2026-11-16-1500-new-groups-the-orchestrators-asks-under-a-collapsed-orchestrator-section.md
  // entries: newEntries, or {id, routed} for the hub's New rows (routed requests and board asks). label heads it, New on a board; empty is what an empty strip says, which a board's never draws.
  // New is a lane's <details> (data-lane new) and its entries the asked ones (an ask the orchestrator filed) leave sit
  // under an Orchestrator sub-head, a <details> too (data-lane new-orchestrator), at the bottom. open: the lanes' remembered
  // state (app-lanes.js), New's open by default and Orchestrator's closed. The count is the main list's. words: the board
  // search's (searchWords), which keep only the entries holding every word in their text or their card's key, title or
  // ticket, mark them, count each list as x of y and open a list that holds a match.
  const newMatches = (e, words) => matchesWords(words, [e.text, e.ref, e.made?.ref, e.made?.title, e.made?.ticket?.id, e.into?.ref]);
  const newStrip = (entries, { label = 'New', empty = '', open = {}, words = [] } = {}) => {
    const draw = (e) => (e.routed ? routedEntry(e.routed) : newEntry(e, words));
    const keep = (list) => (words.length ? list.filter((e) => newMatches(e, words)) : list);
    const count = (shown, all) => (words.length ? `${shown.length} of ${all.length}` : `${all.length}`);
    const opened = (shown, stored) => (words.length && shown.length ? true : stored);
    const main = entries.filter((e) => !e.asked);
    const orchestrator = entries.filter((e) => e.asked);
    const [mainShown, orchestratorShown] = [keep(main), keep(orchestrator)];
    const group = orchestrator.length ? `<details class="new-orchestrator" data-lane="new-orchestrator" ${opened(orchestratorShown, open['new-orchestrator']) ? 'open' : ''}><summary><span class="lane-name">Orchestrator</span><span class="count">${count(orchestratorShown, orchestrator)}</span></summary>${orchestratorShown.map(draw).join('')}</details>` : '';
    const rows = mainShown.length ? mainShown.map(draw).join('') : orchestrator.length || words.length ? '' : `<div class="new-entry new-empty">${esc(empty)}</div>`;
    return `<details class="lane new-lane" data-lane="new" ${opened(mainShown, open.new ?? true) ? 'open' : ''}><summary><span class="lane-name">${esc(label)}</span><span class="count">${count(mainShown, main)}</span></summary><div class="list">${rows}${group}</div></details>`;
  };

  // docs/adr/2026-11-18-0200-a-release-card-waits-in-in-review-until-its-release-is-published.md: a landed release
  // card's line, publishing in orange while the hub watches its tag run, published in green, or its failure in red, the
  // run linked.
  function releaseLine(r) {
    if (!r) return '';
    const run = (words) => (r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${escText(words)} ${LINK_ARROW}</a>` : escText(words));
    if (r.state === 'failed') return `<div class="line3 sub refused release">${run(`release v${r.version} failed${r.failure ? `: ${r.failure}` : ''}`)}</div>`;
    if (r.state === 'published') return `<div class="line3 sub release-published">${run(`published ${r.version}`)}</div>`;
    if (r.state === 'untagged') return `<div class="line3 sub agent release">${DOT}${run(`waits on tag v${r.version}`)}</div>`;
    return `<div class="line3 sub agent release">${DOT}${run(`publishing v${r.version}`)}</div>`;
  }

  const RISK_TONES = { low: 'ready', medium: 'notice', high: 'danger' };
  // What the Next line reads: what the owner's action names (domain.mjs ownerNextOf) while the card carries one, which a
  // tap the page draws as done clears (ui-snapshot.js), else the card's Next.
  const nextWords = (it) => (it.action && it.ownerNext) || it.next;
  // words: the board search's, marked in the title.
  function workLines(it, { unread = 0, words = [] } = {}) {
    const ids = it.ticket ? ticketChip(it) : it.linear?.length ? linearChips(it) : taskChip(it);
    // A card shows its ticket, or Task when it has none.
    const chips = `${prChips(it)}${commentsChip(it)}${commitChip(it)}${reviewChips(it)}${installChip(it)}`;
    // docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md: preheating, planning prototype
    // or planning visual while the orchestrator writes the brief, generating visual while a visual agent draws, in blue.
    const status = it.busyHold ? busyStatus(it.busyHold)
      : it.planning && !it.builder ?`<div class="line3 sub agent planner">${DOT}${esc(it.planning)}</div>`
      : it.land ? landStatus(it)
      : shownWait(it) && !it.builder ? `${it.rebaseFailed ? `<div class="line3 sub">${escText(it.rebaseFailed)}</div>` : ''}${orchestratorStatus(it)}`
      : it.builder ? builderStatus(it)
      : it.refusal ? `<div class="line3 sub refused">${escText(it.refusal)}</div>`
      : it.landStopped ? `<div class="line3 sub">${escText(withCount(it.landStopped.words, it.landStopped.at))}</div>`
      : it.working ? `<div class="line3 sub agent">${thinkingLine(it.workingSince)}</div>`
      : nextWords(it) ? `<div class="line3 sub next${it.lane === 'todo' || it.lane === 'done' || it.ownerBlock ? ' idle' : ''}">Next: ${escText(nextWords(it))}</div>` : '';
    // docs/adr/2026-11-16-2300-review-in-a-thread-launches-a-reviewer.md: a running reviewer's grey row under the status
    // line, whatever else the card shows: what it reviews and for how long.
    const reviewer = it.reviewer ? `<div class="line3 sub agent waiting-gray reviewer">${globalThis.BoardUI.counted('reviewing', `Reviewer · Reviewing the ${it.reviewer.target}`, it.reviewer.since)}</div>` : '';
    const eta = it.eta && it.builder ? `<div class="line3 sub eta">${escText(etaLine(it.eta))}</div>` : '';
    // The owner step's code check, which closes the card when it passes (docs/adr/2026-11-04-2308-an-owner-step-can-carry-a-code-check.md).
    const ownerCheck = it.action?.check;
    const check = !ownerCheck ? '' : ownerCheck.broken ? `<div class="line3 sub refused">${escText(`Check can't run: ${ownerCheck.broken}`)}</div>`
      : `<div class="line3 sub check">${escText(`Checks: ${ownerCheck.words}`)}</div>`;
    const tags = tagChips(it);
    return `${cardActions(it)}<div class="line1 title">${ids ? `${ids} ` : ''}${tags ? `${tags} ` : ''}${marked(it.title, words)}</div>
      ${status}${releaseLine(it.release)}${reviewer}${check}${eta}
      ${chips ? `<div class="line2 meta">${chips}</div>` : ''}
      ${timeLine(it, unread, progressBar(phaseStrip(it)))}`;
  }

  // docs/adr/2026-11-03-1731-each-board-reviews-incoming-prs-that-touch-its-work.md
  // The Auto Review lane, its needs you in the sidebar's needs-you red: one card per incoming PR (board/auto-review.mjs reviewsOf), needs you, then reviewing, then
  // posted. A tap opens the review text and the PR's links, and a review held for the owner offers Post it and Skip,
  // whose tap waits while the server records it (app-lanes.js). Older posted reviews are one line each under Posted earlier.
  const REVIEW_WORDS = { needs: 'needs you', reviewing: 'reviewing', posted: 'posted' };
  const REVIEW_DOTS = { needs: 'rv-needs', reviewing: 'progress', posted: 'done' };
  function reviewDetail(c) {
    const text = c.text ? `<div class="rv-review">${c.state === 'needs' ? '<p class="muted small">Draft, not posted.</p>' : ''}${BoardUI.markdown(c.text)}</div>`
      : '<p class="muted small">Nothing posted yet. Right before posting, Claude reads the PR’s reviews again and adds only new points.</p>';
    const links = `<div class="rv-links"><a href="${esc(c.url)}" target="_blank" rel="noopener">PR #${c.number} on GitHub ${LINK_ARROW}</a>${c.reviewUrl ? `<a href="${esc(c.reviewUrl)}" target="_blank" rel="noopener">The review on GitHub ${LINK_ARROW}</a>` : ''}</div>`;
    const acts = c.state === 'needs' ? `<div class="rv-acts"><button type="button" data-review-answer="post" data-review="${c.number}">Post it</button><button type="button" class="ghost" data-review-answer="skip" data-review="${c.number}">Skip</button></div>` : '';
    const failure = c.failure ? `<p class="rv-failure small">Couldn’t apply your answer: ${esc(c.failure)}</p>` : '';
    return `<div class="rv-detail">${failure}${text}${links}${acts}</div>`;
  }
  const reviewChipsOf = (c) => [badge('quiet', `from ${esc(c.author)}`), ...c.touches.map((t) => badge(c.state === 'needs' ? 'danger' : 'quiet', `touches ${esc(t.ref)}`)), c.asked ? badge('normal', 'asked you') : ''].join(' ');
  const reviewWhen = (c) => `${c.state === 'reviewing' ? 'started ' : ''}${ago(c.at)}`;
  function reviewCard(c, open, words) {
    return `<details class="rv-card" data-review="${c.number}"${open ? ' open' : ''}><summary><span class="status ${REVIEW_DOTS[c.state]}"></span><div class="title-wrap">
      <div class="line1 title">${badge('normal', `PR #${c.number}`)} ${marked(c.title, words)}</div>
      <div class="line3 sub${c.state === 'reviewing' ? ' agent' : ''}">${c.state === 'reviewing' ? DOT : ''}<span class="rv-word s-${c.state}">${REVIEW_WORDS[c.state]}</span> · ${esc(reviewWhen(c))}</div>
      <div class="line2 meta">${reviewChipsOf(c)}</div></div></summary>${reviewDetail(c)}</details>`;
  }
  const reviewLine = (c, open, words) => `<details class="rv-line" data-review="${c.number}"${open ? ' open' : ''}><summary><div class="title">${badge('normal', `PR #${c.number}`)} ${marked(c.title, words)}</div>
    <div class="sub">${esc([c.author, c.state === 'posted' ? `posted ${ago(c.at)}` : 'not posted', c.open ? '' : 'closed'].filter(Boolean).join(' · '))}</div></summary>${reviewDetail(c)}</details>`;
  // reviews: the built board's reviews; open: {lane, earlier, cards: Set of open PR numbers}. words: the board search's,
  // which keep the PRs holding every word in their title or number, count the lane and its fold as x of y, and open them
  // while they hold a match.
  const reviewMatches = (c, words) => matchesWords(words, [c.title, `PR #${c.number}`]);
  function reviewLane(reviews, { open = {}, words = [] } = {}) {
    if (!reviews?.shown) return '';
    const keep = (list) => (words.length ? list.filter((c) => reviewMatches(c, words)) : list);
    const count = (shown, all) => (words.length ? `${shown.length} of ${all.length}` : `${all.length}`);
    const [cards, earlier] = [keep(reviews.cards), keep(reviews.earlier)];
    const needs = reviews.cards.filter((c) => c.state === 'needs').length;
    const shown = (n) => open.cards?.has(n);
    const fold = earlier.length ? `<details class="fold" data-fold="reviews-earlier"${open.earlier || words.length ? ' open' : ''}><summary><span class="lane-name">Posted earlier</span><span class="count">${count(earlier, reviews.earlier)}</span></summary>
      <div class="fold-list">${earlier.map((c) => reviewLine(c, shown(c.number), words)).join('')}</div></details>` : '';
    const waiting = reviews.waiting ? `${reviews.waiting} incoming PR${reviews.waiting === 1 ? '' : 's'} wait${reviews.waiting === 1 ? 's' : ''} until the board is idle.`
      : `No incoming PR touches this board’s work yet.${reviews.at ? ` Checked ${esc(reviews.repo)} ${ago(reviews.at)}.` : ''}`;
    const list = cards.length ? cards.map((c) => reviewCard(c, shown(c.number), words)).join('') : words.length ? '' : `<div class="empty">${waiting}</div>`;
    const lane = words.length && (cards.length || earlier.length) ? true : open.lane !== false;
    return `<details class="lane" data-lane="reviews"${lane ? ' open' : ''}><summary><span class="lane-name">Auto Review</span><span class="count">${count(cards, reviews.cards)}</span>${needs ? `<span class="lane-github"><span class="rv-late">${needs} needs you</span></span>` : ''}</summary>
      <div class="list">${list}${fold}</div></details>`;
  }

  Object.assign(globalThis.BoardUI, { shownWait, markHtml, prChips, commitChip, prName, linearChips, ticketChip, REVIEW, reviewAge, reviewChips, actionWords, tryWords, tryButton, mainBar, installChip, installButton, mergeButton, builderLine, BUILD_PHASES, phaseStrip, phaseMotion, unreadCount, heldUntilWords, holdPicker, workLines, RISK_TONES, newEntries, noOpenTasks, newStrip, askLine, reviewLane, searchWords, cardMatches, FILTER_BOXES, filterHides, filterOnly, filterCounts, filterShowsOnly, filterWords, marked, linkedKeys, hasLinks, cardMenu, LINK, tagChips, boardTags, searchAddChip, addHits, tagHits, tagRow, relatedRow, linkHits, UNTIL, blockedRow, blockHits });
})();
